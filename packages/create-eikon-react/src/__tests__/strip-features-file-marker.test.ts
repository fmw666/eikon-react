/**
 * @file strip-features-file-marker.test.ts
 * @description Regression coverage for the rule that file-level markers are
 *  only honoured on the FIRST LINE of the file. Before this rule, any
 *  documentation that quoted the marker as a literal (in fenced code blocks,
 *  in tree diagrams, in narrative prose) would be silently deleted whenever
 *  the corresponding feature was stripped — see
 *  `packages/template-react/.agent/skills/enable-supabase/SKILL.md`.
 */

// =================================================================================================
// Imports
// =================================================================================================

import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { isBlockStripExempt, stripFeatures } from '../strip-features.js';

// =================================================================================================
// Fixtures
// =================================================================================================

const FLAGS = { supabase: false } as const;

// =================================================================================================
// Tests
// =================================================================================================

describe('stripFeatures — file marker is first-line-only', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'strip-marker-'));
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'x', dependencies: {} })
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('deletes a file whose FIRST line is a feature(file) marker', async () => {
    const file = path.join(dir, 'supabase.ts');
    writeFileSync(
      file,
      ['// @eikon:feature(supabase) file', 'export const x = 1;'].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(existsSync(file)).toBe(false);
  });

  it('keeps a markdown file that mentions the marker inside a code fence', async () => {
    const file = path.join(dir, 'SKILL.md');
    writeFileSync(
      file,
      [
        '---',
        'id: enable-supabase',
        '---',
        '',
        'See:',
        '',
        '```ts',
        '// @eikon:feature(supabase) file',
        'export const supabase = createClient();',
        '```',
      ].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(existsSync(file)).toBe(true);
  });

  it('keeps a doc that mentions the marker in narrative prose', async () => {
    const file = path.join(dir, 'note.md');
    writeFileSync(
      file,
      [
        '# Notes',
        '',
        'Open the file with `// @eikon:feature(supabase) file` on line 1.',
      ].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(existsSync(file)).toBe(true);
  });

  it('honours leading whitespace on the first line', async () => {
    const file = path.join(dir, 'with-indent.ts');
    writeFileSync(
      file,
      [
        '   // @eikon:feature(supabase) file',
        'export const x = 1;',
      ].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(existsSync(file)).toBe(false);
  });

  it('does NOT honour the marker on line 2 even if line 1 is empty', async () => {
    const file = path.join(dir, 'line2.ts');
    writeFileSync(
      file,
      ['', '// @eikon:feature(supabase) file', 'export const x = 1;'].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    // Line-1 must be the marker; empty line 1 doesn't count.
    expect(existsSync(file)).toBe(true);
  });

  it('keeps a file whose first line is a YAML frontmatter delimiter', async () => {
    // `.md` files frequently start with `---` for YAML frontmatter; that
    // guarantees the marker (even if it appears later in the file) is
    // ignored — exactly the case that bit us in real `.agent/skills/*.md`.
    const file = path.join(dir, 'with-frontmatter.md');
    writeFileSync(
      file,
      [
        '---',
        'title: example',
        '---',
        '',
        '// @eikon:feature(supabase) file',
      ].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(existsSync(file)).toBe(true);
  });
});

describe('stripFeatures — markdown keeps quoted marker blocks', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'strip-md-'));
    writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ name: 'x', dependencies: {} })
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('leaves feature and variant example blocks in a .md file untouched', async () => {
    const doc = [
      '# Skill',
      '',
      '```ts',
      '// @eikon:feature(supabase) begin',
      "import { x } from './x';",
      '// @eikon:feature(supabase) end',
      '```',
      '',
      '```css',
      '/* @eikon:variant(design=apple) begin */',
      '.design-apple { --color-primary: #007aff; }',
      '/* @eikon:variant(design=apple) end */',
      '```',
      '',
    ].join('\n');
    const file = path.join(dir, 'SKILL.md');
    writeFileSync(file, doc);
    await stripFeatures(dir, FLAGS, { design: 'default' });
    expect(readFileSync(file, 'utf8')).toBe(doc);
  });

  it('still strips the same blocks in code files', async () => {
    const file = path.join(dir, 'a.ts');
    writeFileSync(
      file,
      [
        '// @eikon:feature(supabase) begin',
        'export const s = 1;',
        '// @eikon:feature(supabase) end',
        'export const a = 1;',
        '',
      ].join('\n')
    );
    await stripFeatures(dir, FLAGS, {});
    expect(readFileSync(file, 'utf8')).toBe('export const a = 1;\n');
  });

  it('isBlockStripExempt matches .md / .mdx in any case and separator', () => {
    expect(isBlockStripExempt('a/b/SKILL.md')).toBe(true);
    expect(isBlockStripExempt('C:\\x\\README.MD')).toBe(true);
    expect(isBlockStripExempt('docs/page.mdx')).toBe(true);
    expect(isBlockStripExempt('src/index.css')).toBe(false);
    expect(isBlockStripExempt('index.html')).toBe(false);
  });

  it('every markdown doc in the shipped template survives a full strip verbatim', async () => {
    // Real-template fence: the most aggressive strip (supabase off, every
    // axis on a value no doc example uses) must not alter any .md file.
    const templateDir = path.resolve(__dirname, '..', '..', 'template');
    const work = mkdtempSync(path.join(tmpdir(), 'strip-md-real-'));
    try {
      await cp(templateDir, work, { recursive: true });
      await stripFeatures(work, FLAGS, {
        platform: 'web',
        design: 'default',
        layout: 'stacked',
        ui: 'custom',
        toastPosition: 'bottom-right',
      });
      const changed: string[] = [];
      for (const rel of await listMarkdown(templateDir, '')) {
        const target = path.join(work, rel);
        // Whole-file removals (platform shells) are covered elsewhere.
        if (!existsSync(target)) continue;
        const [before, after] = await Promise.all([
          readFile(path.join(templateDir, rel), 'utf8'),
          readFile(target, 'utf8'),
        ]);
        if (before !== after) changed.push(rel);
      }
      expect(changed).toEqual([]);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });
});

async function listMarkdown(root: string, rel: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(path.join(root, rel), { withFileTypes: true })) {
    const next = rel ? path.join(rel, entry.name) : entry.name;
    if (entry.isDirectory()) out.push(...(await listMarkdown(root, next)));
    else if (isBlockStripExempt(entry.name)) out.push(next);
  }
  return out;
}
