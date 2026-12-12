import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { applyUiSnapshot } from '../../create-eikon-react/src/apply-ui-snapshot';
import {
  stripFeatures,
  type FeatureFlags,
  type VariantSelections,
} from '../../create-eikon-react/src/strip-features';

import {
  COPY_SKIP,
  getBuildOkPath,
  getCacheDir,
  RM_OPTS,
  TEMPLATE_REACT_DIR,
  UI_SNAPSHOTS_ROOT,
} from './builder-paths';
import { copyTree } from './copy-tree';
import { BUILD_CONCURRENCY } from './builder-config';
import { logError } from './log';
import {
  BUILD_TIMEOUT_MS,
  BuildTimeoutError,
  runViteBuild,
} from './vite-runner';

/**
 * Internal to the builder. The actual scaffold-and-vite-build pipeline plus
 * the FIFO concurrency semaphore (P4.5/P4.6) that caps how many vite builds
 * run at once. `builder.ts` calls `runBuildGated` from `ensureBuild`.
 */

/**
 * Counting-semaphore state for P4.6. `buildSlotsInUse` tracks active
 * runBuild calls; `buildWaiters` is a FIFO of callers awaiting a slot.
 */
let buildSlotsInUse = 0;
const buildWaiters: Array<{ grant: () => void; refuse: (e: Error) => void }> =
  [];
let acceptingBuilds = true;

/**
 * P4.5 + P4.6: queue-and-cap wrapper around `runBuild`. Acquires one
 * of `BUILD_CONCURRENCY` slots before starting the actual build, and
 * aborts the build after `BUILD_TIMEOUT_MS`.
 *
 * The timeout is an AbortSignal threaded into the pipeline rather than a
 * `Promise.race` around it: the race used to reject (and free the slot)
 * while the build — in prod a child process — kept running, so a run of
 * timeouts could stack several ~600 MB builds on the 1 GB machine. Now
 * the promise settles only once the build has actually stopped (the
 * worker is killed and has exited), and only then is the slot released.
 *
 * A failed or aborted build's half-written cache dir is removed so it
 * neither occupies an LRU slot nor lingers until the next boot scrub.
 */
export async function runBuildGated(hash: string, ui: string): Promise<void> {
  await acquireBuildSlot();
  const ctrl = new AbortController();
  const timer = setTimeout(
    () => ctrl.abort(new BuildTimeoutError(hash)),
    BUILD_TIMEOUT_MS
  );
  timer.unref?.();
  try {
    await runBuild(hash, ui, ctrl.signal);
  } catch (e) {
    await rm(getCacheDir(hash), RM_OPTS).catch((rmErr: unknown) => {
      logError('builder_failed_dir_cleanup_failed', rmErr, { hash });
    });
    throw e;
  } finally {
    clearTimeout(timer);
    releaseBuildSlot();
  }
}

/**
 * Stop starting builds (used on shutdown): queued callers are refused and
 * later `runBuildGated` calls fail fast. Builds already running finish.
 */
export function stopAcceptingBuilds(): void {
  acceptingBuilds = false;
  const err = new Error('server is shutting down');
  for (const waiter of buildWaiters.splice(0)) waiter.refuse(err);
}

function acquireBuildSlot(): Promise<void> {
  if (!acceptingBuilds) {
    return Promise.reject(new Error('server is shutting down'));
  }
  if (buildSlotsInUse < BUILD_CONCURRENCY) {
    buildSlotsInUse += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    buildWaiters.push({
      grant: () => {
        buildSlotsInUse += 1;
        resolve();
      },
      refuse: reject,
    });
  });
}

function releaseBuildSlot(): void {
  buildSlotsInUse -= 1;
  const next = buildWaiters.shift();
  if (next) next.grant();
}

/**
 * Build the preview bundle for `hash`. Takes ONLY `ui` — the single
 * playground axis in the build hash (see `hash.ts`) — so the bundle is
 * structurally a function of what the cache key covers. Threading the
 * full input tuple through (as before) relied on `keepAllVariants`
 * neutralising the other axes; any future strip step that read them
 * would have baked the first requester's values into a bundle shared by
 * every request with the same hash.
 */
async function runBuild(
  hash: string,
  ui: string,
  signal: AbortSignal
): Promise<void> {
  const cacheDir = getCacheDir(hash);

  // Drop any half-built leftover so we always start from a clean tree. A
  // ready dist would've short-circuited in ensureBuild, so this branch only
  // runs when the cache entry is missing or partial. On Windows this is the
  // hot path for ENOTEMPTY races; RM_OPTS gives us 5×100ms of retries which
  // is enough to outlast AV/Search/OneDrive file-handle lag in practice.
  await rm(cacheDir, RM_OPTS);
  await mkdir(cacheDir, { recursive: true });

  await copyTree(TEMPLATE_REACT_DIR, cacheDir, COPY_SKIP);
  signal.throwIfAborted();

  const flags: FeatureFlags = {
    // The iframe is a max-capability preview shell. Supabase source stays
    // present so toggling the playground's Supabase flag never rebuilds;
    // the file/code simulator remains the source of truth for whether a
    // real CLI scaffold would include or strip those files.
    supabase: true,
  };
  // Only `ui` is selected. An axis absent from `variants` keeps every one
  // of its marker blocks, which is exactly the max-capability shell.
  const variants: VariantSelections = { ui };
  // The playground used to strip exactly like the CLI so the files
  // panel matched 1:1. That coupling is gone now: the files panel is
  // served by `simulate-strip.ts` (Phase F), and the *built bundle*
  // running in the iframe is a max-capability runtime shell. Every
  // playground value coexists in the build where that is meaningful, and
  // the template's own dispatchers (CSS class on <html>, React Context,
  // component state) pick one based on a postMessage from the shell.
  //
  //   - Only `ui` is passed in `variants`, so platform / design /
  //     layout / toastPosition blocks all survive (mobile PWA meta,
  //     safe-area utilities, Vite base guards, every layout sibling) in
  //     the single preview bundle, and `keepAllVariantFiles` keeps
  //     every per-value file.
  //
  //   - The `ui` axis IS selected — it's a scaffold-time file swap
  //     (Phase J), so each `--ui` value produces a distinct build hash
  //     + cache entry. The LRU cache size accommodates all three.
  //
  //   - `keepShells` preserves both desktop and mobile shell directories
  //     on disk for the cached source tree. The iframe still runs the
  //     Vite web bundle; shell presence is for source inspection only.
  //
  //   - Supabase source is always present in the iframe build. The
  //     generated file tree for `--no-supabase` is shown by
  //     simulate-strip, not by mutating this cache dir.
  //
  // The runtime DEV gate in `app/router.tsx` is the second half of the
  // showcase story: with `mode: 'development'` set on the viteBuild
  // below, `import.meta.env.DEV` evaluates to `true` inside the
  // playground's bundle, so the gated examples routes mount. End users
  // running `npm run build` get a production bundle where the same
  // gate evaluates to `false` and tree-shakes the routes away.
  await stripFeatures(cacheDir, flags, variants, {
    keepAllVariantFiles: true,
    keepShells: true,
  });
  signal.throwIfAborted();

  // Phase J: bake the chosen UI library's components into the cache
  // dir. For `--ui custom` this is a no-op; for `--ui shadcn` /
  // `--ui animate-ui` it swaps the project-authored primitives for the
  // pre-baked snapshot copies so the iframe shows the same files the
  // user would scaffold. Each `ui` value gets its own build hash, so
  // the iframe rebuilds cleanly when the user cycles the selector.
  await applyUiSnapshot(cacheDir, ui, UI_SNAPSHOTS_ROOT);
  signal.throwIfAborted();

  await runViteBuild(
    {
      root: cacheDir,
      base: `/preview/${hash}/`,
      configFile: path.join(cacheDir, 'vite.config.ts'),
      // `mode` flips `import.meta.env.DEV` to `true` in the produced
      // bundle, which is the second half of "the playground is the
      // template's dev environment". The first half (source files
      // present) is now handled by the unconditional `examples` ship in
      // the CLI's strip-features.ts — the showcase directory is part of
      // every scaffold. NOTE: mode alone is NOT sufficient when the host
      // has NODE_ENV='production' (Vite OR-s the two flags) — see
      // `runViteBuildSpawn` for the prod story (per-spawn env override).
      // The in-process dev fallback runs under Vite's dev server, where
      // NODE_ENV is already 'development'.
      mode: 'development',
      build: {
        outDir: 'dist',
        emptyOutDir: true,
        sourcemap: false,
        // We still want production-grade output (minified, no HMR client)
        // because the iframe loads the static dist via the server's
        // pass-through middleware. Only the env semantics change.
        minify: true,
      },
      logLevel: 'warn',
      clearScreen: false,
    },
    hash,
    signal
  );

  // Write the integrity marker LAST, after viteBuild has fully
  // resolved. A cache dir without this file is treated as half-built
  // by `isReady` and gets purged on the next eviction pass. We
  // intentionally don't try/catch — if writing this 1-line file fails,
  // the build is genuinely broken and the caller's error path should
  // surface that.
  await writeFile(getBuildOkPath(hash), `${Date.now()}\n`, 'utf8');
}
