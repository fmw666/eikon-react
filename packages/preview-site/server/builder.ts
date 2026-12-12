import { getTemplateRev } from './fingerprint';
import { hashBuildInputs, type BuildInputs } from './hash';
import { logEvent } from './log';
import { incr, observe } from './metrics';

import { isReady } from './builder-paths';
import {
  capErrors,
  errors,
  ERROR_TTL_MS,
  inflight,
  MAX_CACHED_HASHES,
  MAX_RETAINED_ERRORS,
} from './builder-state';
import { scheduleEviction } from './builder-eviction';
import { runBuildGated, stopAcceptingBuilds } from './builder-run';
import { BUILD_CONCURRENCY } from './builder-config';
import { BUILD_TIMEOUT_MS, BuildTimeoutError } from './vite-runner';

// Re-exported verbatim so `builder.ts`'s public import path is unchanged.
// The implementations live in cohesive internal sibling modules.
export {
  TEMPLATE_REACT_DIR,
  UI_SNAPSHOTS_ROOT,
  getCacheDir,
  getDistDir,
  isReady,
} from './builder-paths';
export { DEFAULT_INPUTS } from './build-inputs';
export {
  getError,
  isBuilding,
  clearAllErrors,
  clearAllCache,
  touchHashServed,
} from './builder-state';
export {
  scrubHalfBuiltCacheDirs,
  selectHashesToEvict,
  type DirStat,
} from './builder-eviction';

export type BuildStatus = 'ready' | 'building' | 'error';

export interface BuildState {
  hash: string;
  status: BuildStatus;
  error?: string;
}

/**
 * Look up (or start) the build for `inputs`. Returns immediately with the
 * current state; callers should poll `isReady(hash)` (or hit the matching
 * /api/build-status endpoint) until they see `ready`.
 *
 * Multiple concurrent requests for the same hash share one inflight build.
 */
export async function ensureBuild(inputs: BuildInputs): Promise<BuildState> {
  const templateRev = await getTemplateRev();
  const hash = hashBuildInputs(inputs, templateRev);

  if (isReady(hash)) {
    incr('cache_hit');
    return { hash, status: 'ready' };
  }

  // A previous attempt errored; surface the failure instead of silently
  // retrying — UNLESS the error has aged past ERROR_TTL_MS, in which
  // case we let a fresh attempt run (P4.7). The dev watcher also clears
  // every error on a template edit (clearAllErrors) for an immediate
  // retry.
  const prevErr = errors.get(hash);
  if (prevErr) {
    if (Date.now() - prevErr.at < ERROR_TTL_MS) {
      incr('cache_error_replay');
      return { hash, status: 'error', error: prevErr.message };
    }
    errors.delete(hash);
  }

  if (!inflight.has(hash)) {
    incr('cache_miss');
    const startedAt = Date.now();
    logEvent('build_started', { hash });
    const promise = runBuildGated(hash, inputs.ui)
      .then(() => {
        const duration_ms = Date.now() - startedAt;
        incr('build_completed');
        observe('build_duration_ms', duration_ms);
        logEvent('build_completed', { hash, duration_ms });
      })
      .catch((e: unknown) => {
        const msg = e instanceof Error ? (e.stack ?? e.message) : String(e);
        errors.set(hash, { message: msg, at: Date.now() });
        capErrors();
        const duration_ms = Date.now() - startedAt;
        // Distinguish a timeout-kill from a genuine failure for at-a-glance
        // grep-ability.
        const isTimeout = e instanceof BuildTimeoutError;
        incr(isTimeout ? 'build_timeout' : 'build_failed');
        logEvent('build_failed', {
          hash,
          duration_ms,
          timeout: isTimeout,
          error_message: e instanceof Error ? e.message : String(e),
        });
      })
      .finally(() => {
        inflight.delete(hash);
        // Schedule LRU eviction off the request path; serialised so multiple
        // overlapping builds don't trip over each other on the filesystem.
        scheduleEviction();
      });
    inflight.set(hash, promise);
  }

  return { hash, status: 'building' };
}

/**
 * Resolve once the in-flight build for `hash` (if any) has settled. Never
 * rejects — the outcome is read back via `isReady` / `getError`.
 */
export function waitForBuild(hash: string): Promise<void> {
  return inflight.get(hash) ?? Promise.resolve();
}

/**
 * `ensureBuild` + wait for the outcome. Used by the boot pre-warm and the
 * Docker-time pre-baker, which need to know whether the build succeeded
 * rather than just that it started.
 */
export async function buildAndWait(inputs: BuildInputs): Promise<BuildState> {
  const first = await ensureBuild(inputs);
  if (first.status !== 'building') return first;
  await waitForBuild(first.hash);
  if (isReady(first.hash)) return { hash: first.hash, status: 'ready' };
  return {
    hash: first.hash,
    status: 'error',
    error: errors.get(first.hash)?.message ?? 'build did not complete',
  };
}

/**
 * Shutdown helper: refuse new builds, then wait for the running ones to
 * finish so none is killed between writing `dist/` and its `.build-ok`
 * marker. Bounded by `BUILD_TIMEOUT_MS` (each build aborts itself).
 */
export async function drainBuilds(): Promise<void> {
  stopAcceptingBuilds();
  await Promise.allSettled([...inflight.values()]);
}

/**
 * Test-only escape hatch for the error map. The error cap is enforced by
 * a non-exported `capErrors()`; this lets tests prime the map and assert
 * the cap is honoured without going through the build flow.
 *
 * @internal — do NOT import from production code paths.
 */
export const __testHooks = {
  capErrors,
  setError(hash: string, msg: string): void {
    errors.set(hash, { message: msg, at: Date.now() });
  },
  countErrors(): number {
    return errors.size;
  },
  clearErrors(): void {
    errors.clear();
  },
  MAX_RETAINED_ERRORS,
  MAX_CACHED_HASHES,
  ERROR_TTL_MS,
  BUILD_TIMEOUT_MS,
  BUILD_CONCURRENCY,
};
