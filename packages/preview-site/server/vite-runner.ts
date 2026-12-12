/**
 * @file vite-runner.ts
 * @description Runs a single cancellable `viteBuild`, in a killable child
 * process when the bundled worker is available. Extracted from `builder.ts`
 * so the build-cache orchestration there isn't interleaved with
 * process/timeout plumbing. This module holds NO build-cache state — it's
 * a pure "run this build, stop it when told to" utility.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, type ChildProcess } from 'node:child_process';

import { build as viteBuild } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * P4.5: Hard ceiling on one whole build (template copy + strip + snapshot
 * + viteBuild). The 1 GB Fly machine has been observed to wedge for
 * >10 min when the bundler enters a pathological import graph; abort
 * after this window so callers see an error instead of hanging forever.
 * Enforced by `runBuildGated` (builder-run.ts) through an AbortSignal.
 */
export const BUILD_TIMEOUT_MS = 60_000;

/**
 * Grace window between SIGTERM and SIGKILL. SIGTERM gives Vite a chance
 * to flush partial state; if the process is wedged on CPU, SIGKILL goes
 * out 2 s later. The choice of 2 s is conservative — viteBuild's only
 * meaningful response to SIGTERM is "exit fast", so a healthy build
 * exits well within this window.
 */
export const BUILD_KILL_GRACE_MS = 2_000;

/** Raised (as the abort reason) when a build exceeds `BUILD_TIMEOUT_MS`. */
export class BuildTimeoutError extends Error {
  override readonly name = 'BuildTimeoutError';
  constructor(hash: string, ms: number = BUILD_TIMEOUT_MS) {
    super(`build timed out after ${(ms / 1000).toFixed(0)}s (hash=${hash})`);
  }
}

/**
 * Path to the bundled `build-worker.js` next to `prod.js`. Resolved at
 * module load: in the prod image this resolves to `dist-server/build-worker.js`,
 * in dev (running TS source through Vite's loader) the file does not exist
 * and `runViteBuild` falls back to an in-process call. Auto-detection
 * keeps the dev story the same (no separate `tsup --watch` dance) while
 * letting prod inherit kill-on-timeout semantics for free.
 */
const BUILD_WORKER_PATH = path.resolve(__dirname, 'build-worker.js');
const USE_BUILD_WORKER = existsSync(BUILD_WORKER_PATH);

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error('build aborted');
}

/**
 * Run a single viteBuild, cancellable through `signal`. In production
 * (when the bundled `build-worker.js` exists next to this module) the
 * call is delegated to a child process so an abort can SIGKILL a wedged
 * build — and the returned promise settles only once that child has
 * EXITED, so the caller's concurrency slot is never released while the
 * build is still consuming memory. In dev the call stays in-process:
 * Vite has no AbortSignal, so an abort only rejects the promise and the
 * orphaned build finishes in the background (acceptable on a dev box;
 * the killability win is a prod concern).
 */
export async function runViteBuild(
  options: Parameters<typeof viteBuild>[0],
  hash: string,
  signal: AbortSignal
): Promise<void> {
  signal.throwIfAborted();
  if (USE_BUILD_WORKER) {
    await runViteBuildSpawn(options, hash, signal);
    return;
  }
  const build = viteBuild(options).then(() => undefined);
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    build.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      (e: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      }
    );
  });
}

/**
 * Spawn `build-worker.js` to run viteBuild in a child process; on abort
 * send SIGTERM, then SIGKILL after `BUILD_KILL_GRACE_MS`, and reject only
 * after the child has exited. The worker's stdout/stderr is forwarded to
 * the parent so build errors land in `fly logs` next to the structured
 * `build_*` events that carry the hash.
 *
 * `env: { ...process.env, NODE_ENV: 'development' }` is the load-bearing
 * detail: the parent runs with `NODE_ENV=production` (Fly config), but
 * the worker MUST see `development` so Vite's `import.meta.env.DEV`
 * evaluates to true in the produced bundle (Vite OR-s `mode` with
 * NODE_ENV). Passing the env here scopes the override to just this child.
 */
async function runViteBuildSpawn(
  options: Parameters<typeof viteBuild>[0],
  hash: string,
  signal: AbortSignal
): Promise<void> {
  const json = JSON.stringify(options);
  const child: ChildProcess = spawn(
    process.execPath,
    [BUILD_WORKER_PATH, json],
    {
      stdio: ['ignore', 'inherit', 'inherit'],
      env: { ...process.env, NODE_ENV: 'development' },
    }
  );
  let killTimer: NodeJS.Timeout | undefined;
  const onAbort = (): void => {
    child.kill('SIGTERM');
    killTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }, BUILD_KILL_GRACE_MS);
    killTimer.unref?.();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    await new Promise<void>((resolve, reject) => {
      child.once('exit', (code, sig) => {
        if (signal.aborted) {
          reject(abortReason(signal));
          return;
        }
        if (code === 0) {
          resolve();
          return;
        }
        reject(
          new Error(
            `build worker exited with ${
              sig ? `signal ${sig}` : `code ${code ?? 'null'}`
            } (hash=${hash}). See preceding stderr lines for the viteBuild rejection.`
          )
        );
      });
      child.once('error', (err) => reject(err));
    });
  } finally {
    signal.removeEventListener('abort', onAbort);
    if (killTimer) clearTimeout(killTimer);
  }
}
