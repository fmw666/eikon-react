/**
 * @file skip-list-parity.test.ts
 * @description Safety net for the "single source of truth" comment at the
 *  top of `skip-list.ts`. The TS touchpoints import `TEMPLATE_COPY_SKIP`
 *  directly and are kept honest by the compiler; the raw-Node tooling
 *  (`scripts/sync-template.mjs`, `scripts/e2e-verify.mjs`) runs before tsup,
 *  so it reads a duplicated literal from `scripts/template-copy-skip.mjs`.
 *  This test reads that module's source and asserts the duplicate matches,
 *  failing CI before the drift can ship.
 *
 *  It also fences the list's *coverage*: the committed `template/` payload
 *  must not contain a skipped name, and every top-level dot-entry of
 *  `template-react/` must be either a known user-facing file or skipped —
 *  so a new tool artefact (like the `.vibe-risk-history.json` that used to
 *  leak into every scaffold) fails here instead of shipping.
 */

// =================================================================================================
// Imports
// =================================================================================================

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TEMPLATE_COPY_SKIP } from '../skip-list.js';

// =================================================================================================
// Helpers
// =================================================================================================

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const REPO_PACKAGES = path.resolve(__dirname, '..', '..', '..');

/**
 * Parse the basenames out of a `new Set([...])` literal in a source file.
 * We do this with a regex because the consumer files we need to read are
 * either .mjs (cannot import TS) or live in another tsconfig project; a
 * regex is cheaper than wiring up cross-package imports just for one test.
 *
 * Matches: `'foo'`, `"foo"`, `\`foo\``, optionally with leading dot for
 * dotfiles. Whitespace and trailing commas are tolerated.
 */
function extractSetEntries(source: string, varName: string): Set<string> {
  const setStart = source.indexOf(`${varName} = new Set([`);
  if (setStart === -1) {
    throw new Error(`Could not find "${varName} = new Set([" in source`);
  }
  const sliceStart = setStart + `${varName} = new Set([`.length;
  const sliceEnd = source.indexOf(']);', sliceStart);
  if (sliceEnd === -1) {
    throw new Error(`Could not find closing "]);" after "${varName}"`);
  }
  const body = source.slice(sliceStart, sliceEnd);
  const out = new Set<string>();
  // Match string literals; tolerate single quotes, double quotes, backticks.
  // Comments between entries are fine — they don't contain quoted strings
  // that look like skip names.
  const re = /['"`]([.A-Za-z0-9_-]+)['"`]/g;
  for (const m of body.matchAll(re)) {
    out.add(m[1]!);
  }
  if (out.size === 0) {
    throw new Error(`No entries extracted from "${varName}"`);
  }
  return out;
}

async function readSkipNamesFrom(
  relPath: string,
  varName: string
): Promise<Set<string>> {
  const abs = path.resolve(REPO_PACKAGES, relPath);
  const source = await readFile(abs, 'utf8');
  return extractSetEntries(source, varName);
}

// =================================================================================================
// Tests
// =================================================================================================

describe('skip-list parity', () => {
  it('scripts/template-copy-skip.mjs mirror equals TEMPLATE_COPY_SKIP', async () => {
    const fromScript = await readSkipNamesFrom(
      'create-eikon-react/scripts/template-copy-skip.mjs',
      'TEMPLATE_COPY_SKIP_MIRROR'
    );
    expect([...fromScript].sort()).toEqual([...TEMPLATE_COPY_SKIP].sort());
  });

  it('TEMPLATE_COPY_SKIP itself round-trips through the regex extractor', async () => {
    // Sanity: if the regex breaks, every other assertion in this file
    // could silently pass with an empty set. Read the canonical file
    // through the same extractor and assert it matches the in-memory set.
    const fromSource = await readSkipNamesFrom(
      'create-eikon-react/src/skip-list.ts',
      'TEMPLATE_COPY_SKIP: ReadonlySet<string>'
    );
    expect([...fromSource].sort()).toEqual([...TEMPLATE_COPY_SKIP].sort());
  });

  it('every entry is a basename (no slashes, no globs)', () => {
    for (const name of TEMPLATE_COPY_SKIP) {
      expect(name).not.toMatch(/[/\\*?]/);
      expect(name.length).toBeGreaterThan(0);
    }
  });

  it('contains the load-bearing entries the README/docs promise', () => {
    // Pin the contract so doc updates and code stay aligned. Adding an entry
    // here when you add one to skip-list.ts is the cheapest way to surface
    // the change in code review.
    const expected = [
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
    ];
    for (const name of expected) {
      expect(TEMPLATE_COPY_SKIP.has(name)).toBe(true);
    }
  });

  it('every top-level dot-entry of template-react is user-facing or skipped', async () => {
    // Dot-entries are where tool artefacts land (scan histories, caches,
    // local agent config). Each one must be classified: either it ships to
    // users (add it here) or it is bookkeeping (add it to skip-list.ts).
    // `.DS_Store` is OS noise that npm already drops from tarballs.
    const USER_FACING_DOT_ENTRIES = new Set([
      '.agent',
      '.github',
      '.gitignore',
      '.env.example',
      '.prettierrc.json',
    ]);
    const OS_NOISE = new Set(['.DS_Store']);
    const entries = await readdir(path.join(REPO_PACKAGES, 'template-react'));
    const unclassified = entries.filter(
      (name) =>
        name.startsWith('.') &&
        !USER_FACING_DOT_ENTRIES.has(name) &&
        !TEMPLATE_COPY_SKIP.has(name) &&
        !OS_NOISE.has(name)
    );
    expect(
      unclassified,
      'classify these as user-facing (this test) or bookkeeping (skip-list.ts)'
    ).toEqual([]);
  });

  it('the committed template/ payload contains no skipped name', async () => {
    const leaked: string[] = [];
    async function walk(dir: string, rel: string): Promise<void> {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const next = rel ? `${rel}/${entry.name}` : entry.name;
        if (TEMPLATE_COPY_SKIP.has(entry.name)) {
          leaked.push(next);
          continue;
        }
        if (entry.isDirectory()) await walk(path.join(dir, entry.name), next);
      }
    }
    await walk(path.join(REPO_PACKAGES, 'create-eikon-react', 'template'), '');
    expect(leaked).toEqual([]);
  });
});
