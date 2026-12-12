/**
 * @file prebuild-variants.ts
 * @description Docker-build-time pre-baker for the preview shells.
 *
 * The deployed playground uses ONE max-capability iframe bundle per
 * (template-rev, `ui`) pair. Every other playground parameter is
 * pushed into the iframe at runtime, but `ui` is a scaffold-time file
 * swap (Phase J) so each `--ui` value produces its own build hash. We
 * prebake every `ui` value from the params schema so a cold visitor
 * selecting any of them gets a cache hit instead of paying 5–15s of
 * Vite cold-start on the 1GB Fly machine.
 */

import { getParam } from '../src/lib/params-schema';
import { buildAndWait, DEFAULT_INPUTS, TEMPLATE_REACT_DIR } from '../server/builder';

function uiValues(): readonly string[] {
  const def = getParam('ui');
  if (!def || def.kind !== 'enum') {
    throw new Error('params-schema has no enum `ui` param');
  }
  return def.values;
}

async function main(): Promise<void> {
  // Only matters for the in-process fallback (no bundled build worker);
  // the worker path sets NODE_ENV=development per spawned build.
  process.env.NODE_ENV = 'development';

  const values = uiValues();
  console.log(`[prebuild] template root: ${TEMPLATE_REACT_DIR}`);
  console.log(
    `[prebuild] pre-warming ${values.length} ui shell(s): ${values.join(', ')}`
  );

  const t0 = Date.now();
  // Sequential, not parallel: viteBuild is ~600 MB peak per build and
  // the image is built on small builders. Each build is bounded by
  // BUILD_TIMEOUT_MS (it aborts itself), so a wedged build fails the
  // Docker layer instead of hanging it.
  for (const ui of values) {
    const tShell = Date.now();
    const state = await buildAndWait({ ...DEFAULT_INPUTS, ui });
    if (state.status !== 'ready') {
      throw new Error(`[${ui}] ${state.error ?? '<no message>'}`);
    }
    const dt = Date.now() - tShell;
    console.log(`  [${state.hash}] ui=${ui}  (${(dt / 1000).toFixed(1)}s)`);
  }
  const total = Date.now() - t0;
  console.log(`[prebuild] done in ${(total / 1000).toFixed(1)}s`);
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? (err.stack ?? err.message) : String(err);
  console.error(`[prebuild] FAILED:\n${msg}`);
  process.exit(1);
});
