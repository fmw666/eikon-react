import { createHash } from 'node:crypto';

/**
 * Full playground parameter snapshot.
 *
 * The preview iframe is built as a max-capability runtime shell, so only
 * `ui` affects the built bundle (and the hash). The rest still travel
 * through the API because the file/code simulator consumes the full
 * tuple.
 */
export interface BuildInputs {
  platform: string;
  supabase: boolean;
  pm: string;
  design: string;
  layout: string;
  ui: string;
  toastPosition: string;
}

/**
 * Bump whenever the build pipeline's interpretation changes in a way that
 * should invalidate every cache entry on disk.
 *
 * Bumps:
 *   1 - initial cache schema.
 *   2 - platform stripping changed cache shape.
 *   3 - design / ui / layout / toastPosition became runtime-only.
 *   4 - iframe became a max-capability runtime shell; every playground
 *       param is excluded from the build hash and the file/code simulator
 *       is the CLI-output authority.
 *   5 - the `ui` axis is again a scaffold-time switch (Phase J): each
 *       value lays down a different `src/shared/ui/*` snapshot, so the
 *       three values must produce distinct cache entries / built bundles.
 *       The other axes stay runtime-only.
 *   6 - `templateRev` also covers the `--ui` snapshots and the strip
 *       engine source (previously editing either served a stale bundle).
 *
 * Still bump this for changes to the build pipeline itself
 * (`builder-run.ts` options, Vite config) — those are not fingerprinted.
 */
const CACHE_SCHEMA_VERSION = 6;

/** Length of the hex digest `hashBuildInputs` emits. */
export const BUILD_HASH_LENGTH = 12;

/** True when `s` has the exact shape of a `hashBuildInputs` output. */
export function isBuildHash(s: string): boolean {
  return /^[0-9a-f]{12}$/.test(s);
}

/**
 * Deterministic short hash of the build-relevant inputs plus the source
 * revision from `fingerprint.ts` (template + ui snapshots + engine).
 *
 * The preview bundle is mostly param-agnostic: design / layout /
 * toastPosition / platform / supabase / pm are runtime axes the iframe
 * receives via postMessage. The `ui` axis is the exception — it bakes
 * different component source files into the bundle, so it MUST be part
 * of the hash so each value produces its own cache dir and Vite build.
 */
export function hashBuildInputs(
  inputs: BuildInputs,
  templateRev: string
): string {
  const ordered = {
    cacheSchema: CACHE_SCHEMA_VERSION,
    templateRev,
    ui: inputs.ui,
  };
  return createHash('sha256')
    .update(JSON.stringify(ordered))
    .digest('hex')
    .slice(0, BUILD_HASH_LENGTH);
}
