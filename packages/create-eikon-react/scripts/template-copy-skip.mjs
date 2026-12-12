// Raw-Node MIRROR of `TEMPLATE_COPY_SKIP` (src/skip-list.ts).
//
// The `.mjs` tooling (sync-template.mjs, the e2e / smoke leak checks) runs from raw
// `node` BEFORE tsup compiles the CLI, so it cannot import the TS
// source-of-truth. This module is the one place that duplicates the
// literal for that tooling; `src/__tests__/skip-list-parity.test.ts`
// asserts the two are equal — when adding/removing an entry, update BOTH.
//
// Kept side-effect free (unlike sync-template.mjs, which syncs on import)
// so any script can import it. The parity test extracts the names with a
// regex, so keep the list as a single-line-per-entry array of string
// literals. See src/skip-list.ts for the meaning of each entry.

export const TEMPLATE_COPY_SKIP_MIRROR = new Set([
  'node_modules',
  'dist',
  'coverage',
  '.vite',
  '.turbo',
  '.tsbuildinfo',
  '.preview-cache',
  '.git',
  'template-snapshots',
  '.vibe-risk',
  '.vibe-risk-history.json',
  '.vibe-riskrc.json',
  '.claude',
]);
