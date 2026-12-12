import { createHash, type Hash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { TEMPLATE_COPY_SKIP } from '../../create-eikon-react/src/skip-list';

import { ENGINE_REV_ROOTS, REV_ROOTS } from './builder-paths';

/**
 * "Template revision" — a short content hash over every source tree that
 * feeds a preview build: the template itself, the pre-baked `--ui`
 * snapshots `applyUiSnapshot` lays over it, and the strip engine source
 * that transforms it (see `REV_ROOTS` in `builder-paths.ts`). Mixing this
 * into the cache key gives us automatic invalidation: editing anything in
 * any of those trees produces a different rev → different hash → cold
 * rebuild, while previously-built dirs simply become orphans on disk
 * (later reclaimed by LRU eviction).
 *
 * The result is cached in-memory; `invalidateTemplateRev()` should be
 * called from the dev server's file watcher whenever a watched file
 * changes.
 */

// Inside the template root this MUST hash exactly the entries the builder
// copies, otherwise editing a watched file would either leave a stale
// cacheDir on disk (wrong fingerprint → no rebuild) or burn rebuilds for
// changes the build doesn't actually see. We literally reuse the CLI's
// skip set so the two cannot drift.
const FINGERPRINT_SKIP = TEMPLATE_COPY_SKIP;

let cached: string | null = null;
let pending: Promise<string> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
/**
 * Bumped by every invalidation. A computation only publishes its result
 * into `cached` if no invalidation happened while it was walking the
 * tree — otherwise an edit landing mid-walk would pin a rev computed
 * from the pre-edit contents until the NEXT edit.
 */
let generation = 0;

const INVALIDATE_DEBOUNCE_MS = 80;

/** Swappable in tests so the invalidation race can be driven deterministically. */
let compute: () => Promise<string> = computeFullRev;

/**
 * Test-only seam: replace the tree walk with a controllable stub (pass
 * `null` to restore the real walk).
 *
 * @internal — do NOT import from production code paths.
 */
export const __fingerprintTestHooks = {
  setCompute(fn: (() => Promise<string>) | null): void {
    compute = fn ?? computeFullRev;
  },
};

export function invalidateTemplateRev(): void {
  generation += 1;
  cached = null;
  pending = null;
}

/**
 * Coalesce a burst of file-watcher events into a single invalidation. When
 * a developer saves multiple files quickly (e.g. format-on-save touching
 * ~10 files in one IDE action), this turns N invalidations into 1.
 *
 * Callers (typically the dev-server watcher) can pass an optional callback
 * that runs ONCE per coalesced burst — handy for things like clearing the
 * per-hash file-tree cache or wiping stale error entries.
 */
export function scheduleInvalidateTemplateRev(onFlush?: () => void): void {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    invalidateTemplateRev();
    onFlush?.();
  }, INVALIDATE_DEBOUNCE_MS);
}

/**
 * Content hash over the live source roots (`REV_ROOTS`, which the dev
 * watcher tracks) plus the strip-engine source (`ENGINE_REV_ROOTS`).
 * Memoised until the next `invalidateTemplateRev()`; concurrent callers
 * share one walk.
 */
export async function getTemplateRev(): Promise<string> {
  if (cached) return cached;
  if (pending) return pending;
  const gen = generation;
  const p = compute()
    .then((rev) => {
      if (gen === generation) cached = rev;
      return rev;
    })
    .finally(() => {
      if (pending === p) pending = null;
    });
  pending = p;
  return p;
}

/**
 * The engine is code the running process has already imported, so its
 * hash is taken ONCE per process (never invalidated): an engine edit only
 * takes effect after a restart, and only then should it change the key.
 * Re-hashing it on every invalidation would mint a "new engine" key for a
 * bundle still built by the old in-memory code.
 */
let engineRev: Promise<string> | null = null;
function getEngineRev(): Promise<string> {
  engineRev ??= computeRev(ENGINE_REV_ROOTS);
  return engineRev;
}

async function computeFullRev(): Promise<string> {
  const [live, engine] = await Promise.all([
    computeRev(REV_ROOTS),
    getEngineRev(),
  ]);
  return createHash('sha256')
    .update(`${live}:${engine}`)
    .digest('hex')
    .slice(0, 12);
}

async function computeRev(roots: readonly string[]): Promise<string> {
  const hasher = createHash('sha256');
  for (const [i, root] of roots.entries()) {
    // Root separator so moving a file between roots changes the rev.
    hasher.update(`\0root:${i}\0`);
    await walk(root, root, hasher);
  }
  return hasher.digest('hex').slice(0, 12);
}

async function walk(root: string, dir: string, hasher: Hash): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  // Sort for deterministic ordering across platforms/file systems.
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (FINGERPRINT_SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(root, full, hasher);
    } else if (entry.isFile()) {
      const rel = path.relative(root, full).replace(/\\/g, '/');
      let buf: Buffer;
      try {
        buf = await readFile(full);
      } catch {
        continue;
      }
      hasher.update(rel);
      hasher.update('\0');
      hasher.update(buf);
      hasher.update('\0');
    }
  }
}
