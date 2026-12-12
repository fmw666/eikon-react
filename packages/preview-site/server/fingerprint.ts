import { createHash, type Hash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { TEMPLATE_COPY_SKIP } from '../../create-eikon-react/src/skip-list';

/**
 * "Template revision" — a short content hash of every file we copy into the
 * per-variant build dir. Mixing this into the cache key gives us automatic
 * invalidation: when a developer edits anything inside template-react/, the
 * next /api/build call computes a different rev → different hash → cold
 * rebuild, while previously-built dirs simply become orphans on disk.
 *
 * The result is cached in-memory; `invalidate()` should be called from the
 * dev server's file watcher whenever a watched file changes.
 */

// MUST hash exactly the same entries the builder copies, otherwise editing
// a watched file would either leave a stale cacheDir on disk (wrong
// fingerprint → no rebuild) or burn rebuilds for changes the build doesn't
// actually see. We literally reuse the CLI's skip set so the two cannot drift.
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
let compute: (dir: string) => Promise<string> = (dir) => computeRev(dir);

/**
 * Test-only seam: replace the tree walk with a controllable stub (pass
 * `null` to restore the real walk).
 *
 * @internal — do NOT import from production code paths.
 */
export const __fingerprintTestHooks = {
  setCompute(fn: ((dir: string) => Promise<string>) | null): void {
    compute = fn ?? ((dir) => computeRev(dir));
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

export async function getTemplateRev(templateDir: string): Promise<string> {
  if (cached) return cached;
  if (pending) return pending;
  const gen = generation;
  const p = compute(templateDir)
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

async function computeRev(dir: string): Promise<string> {
  const hasher = createHash('sha256');
  await walk(dir, dir, hasher);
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
