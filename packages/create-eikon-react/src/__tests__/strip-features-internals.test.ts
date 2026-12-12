import { describe, it, expect } from 'vitest';

import {
  isInsideDesktopShellTree,
  isInsideMobileShellTree,
  isInsideSupabaseTree,
  runWithConcurrency,
  stripBlocksForFeature,
  stripBlocksForVariant,
} from '../strip-features';

describe('runWithConcurrency', () => {
  it('runs every task to completion (side-effect contract — return value is void)', async () => {
    // The pool intentionally returns void; we record completion via a
    // shared array so the test can still verify "every task ran". This
    // matches the helper's audited contract — callers in strip-features
    // always discarded the returned values, so the array allocation has
    // been removed.
    const seen: number[] = [];
    const tasks = Array.from({ length: 20 }, (_, i) => async () => {
      seen.push(i);
    });
    const out = await runWithConcurrency(tasks, 4);
    expect(out).toBeUndefined();
    expect(seen.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i)
    );
  });

  it('bounds the in-flight count by `limit`', async () => {
    let inFlight = 0;
    let peak = 0;
    const tasks = Array.from({ length: 30 }, () => async () => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      // Yield to the event loop a few times so concurrency can build up.
      await new Promise<void>((r) => setTimeout(r, 1));
      inFlight--;
    });
    await runWithConcurrency(tasks, 4);
    expect(peak).toBeLessThanOrEqual(4);
    expect(peak).toBeGreaterThan(1);
  });

  it('handles 0 and 1 task as fast paths', async () => {
    await expect(runWithConcurrency([], 8)).resolves.toBeUndefined();
    let invoked = false;
    await runWithConcurrency([
      async () => {
        invoked = true;
      },
    ], 8);
    expect(invoked).toBe(true);
  });

  it('rejects if any task rejects', async () => {
    await expect(
      runWithConcurrency(
        [
          () => Promise.resolve('ok'),
          () => Promise.reject(new Error('boom')),
        ],
        4
      )
    ).rejects.toThrow('boom');
  });
});

describe('strip block regex caching', () => {
  /*
   * Caching is implementation detail; the test is that repeated calls
   * produce IDENTICAL output regardless of call order. (A buggy cache
   * — e.g. one that mutated lastIndex across calls — would have ordering
   * artefacts that this exercises.)
   */
  const sample = [
    '// @eikon:feature(supabase) begin',
    'const s = sb();',
    '// @eikon:feature(supabase) end',
    'console.log("kept");',
    '// @eikon:feature(supabase) begin',
    'const s2 = sb();',
    '// @eikon:feature(supabase) end',
  ].join('\n');

  it('produces stable output across repeated calls', () => {
    const a = stripBlocksForFeature(sample, 'supabase');
    const b = stripBlocksForFeature(sample, 'supabase');
    const c = stripBlocksForFeature(sample, 'supabase');
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(a).not.toContain('@eikon:feature(supabase)');
  });

  it('handles multiple features without cross-contamination', () => {
    const mixed = [
      '// @eikon:feature(supabase) begin',
      'const s = sb();',
      '// @eikon:feature(supabase) end',
      '// @eikon:feature(analytics) begin',
      'const t = trackEvent();',
      '// @eikon:feature(analytics) end',
    ].join('\n');
    const removedSupabase = stripBlocksForFeature(mixed, 'supabase');
    expect(removedSupabase).toContain('const t = trackEvent();');
    expect(removedSupabase).not.toContain('const s = sb();');

    const removedAnalytics = stripBlocksForFeature(mixed, 'analytics');
    expect(removedAnalytics).toContain('const s = sb();');
    expect(removedAnalytics).not.toContain('const t = trackEvent();');
  });
});

describe('stripBlocksForVariant regex caching', () => {
  // The axis name + value pairs below are intentionally synthetic ('foo' /
  // 'bar') so this mechanism-level test is obviously decoupled from
  // `VARIANT_CHOICES` in src/index.ts. stripBlocksForVariant doesn't validate
  // values, it just matches marker pairs by string equality.
  const sample = [
    '// @eikon:variant(design=foo) begin',
    'const x = "foo";',
    '// @eikon:variant(design=foo) end',
    '// @eikon:variant(design=bar) begin',
    'const x = "bar";',
    '// @eikon:variant(design=bar) end',
  ].join('\n');

  it('keeps the chosen value across repeated calls', () => {
    const a = stripBlocksForVariant(sample, 'design', 'foo');
    const b = stripBlocksForVariant(sample, 'design', 'foo');
    expect(a).toBe(b);
    expect(a).toContain('const x = "foo";');
    expect(a).not.toContain('const x = "bar";');
  });

  it('flips correctly between different keepValues on the same axis', () => {
    const m = stripBlocksForVariant(sample, 'design', 'foo');
    const b = stripBlocksForVariant(sample, 'design', 'bar');
    expect(m).toContain('"foo"');
    expect(m).not.toContain('"bar"');
    expect(b).toContain('"bar"');
    expect(b).not.toContain('"foo"');
  });
});

describe('block strip preserves the surrounding layout', () => {
  // Regression: the end-marker regex used `end\s*`, which ran across the
  // marker's own newline and ate the next line's indentation (and any
  // blank lines), so the first line after every stripped block was dedented.
  it('feature block: next line keeps its indentation', () => {
    const src = [
      'function f() {',
      '  // @eikon:feature(supabase) begin',
      '  useSupabase();',
      '  // @eikon:feature(supabase) end',
      '  return 1;',
      '}',
      '',
    ].join('\n');
    expect(stripBlocksForFeature(src, 'supabase')).toBe(
      ['function f() {', '  return 1;', '}', ''].join('\n')
    );
  });

  it('variant block: blank line after the end marker survives', () => {
    const src = [
      'const a = 1;',
      '// @eikon:variant(design=apple) begin',
      'const apple = true;',
      '// @eikon:variant(design=apple) end',
      '',
      '    const indented = 2;',
      '',
    ].join('\n');
    expect(stripBlocksForVariant(src, 'design', 'default')).toBe(
      ['const a = 1;', '', '    const indented = 2;', ''].join('\n')
    );
  });

  it('CRLF input: only the marker lines and block body are removed', () => {
    const src =
      'a\r\n  /* @eikon:variant(platform=mobile) begin */\r\n  b\r\n' +
      '  /* @eikon:variant(platform=mobile) end */\r\n  c\r\n';
    expect(stripBlocksForVariant(src, 'platform', 'web')).toBe('a\r\n  c\r\n');
  });

  it('kept sibling after a stripped sibling keeps its indentation', () => {
    const src = [
      'const m = {',
      '  // @eikon:variant(layout=stacked) begin',
      '  stacked: A,',
      '  // @eikon:variant(layout=stacked) end',
      '  // @eikon:variant(layout=sidebar) begin',
      '  sidebar: B,',
      '  // @eikon:variant(layout=sidebar) end',
      '};',
      '',
    ].join('\n');
    expect(stripBlocksForVariant(src, 'layout', 'sidebar')).toBe(
      [
        'const m = {',
        '  // @eikon:variant(layout=sidebar) begin',
        '  sidebar: B,',
        '  // @eikon:variant(layout=sidebar) end',
        '};',
        '',
      ].join('\n')
    );
  });
});

describe('directory removal predicates', () => {
  it('match the root-anchored segment and its descendants', () => {
    expect(isInsideSupabaseTree('src/shared/supabase')).toBe(true);
    expect(isInsideSupabaseTree('src/shared/supabase/client.ts')).toBe(true);
    expect(isInsideDesktopShellTree('apps/desktop/src-tauri/Cargo.toml')).toBe(true);
    expect(isInsideMobileShellTree('apps/mobile')).toBe(true);
  });

  it('do not match sibling prefixes or nested look-alikes', () => {
    expect(isInsideSupabaseTree('src/shared/supabase-helpers/x.ts')).toBe(false);
    expect(isInsideDesktopShellTree('apps/desktop-legacy')).toBe(false);
    // Only the project-root `apps/` holds platform shells.
    expect(isInsideDesktopShellTree('src/apps/desktop')).toBe(false);
    expect(isInsideMobileShellTree('docs/apps/mobile/README.md')).toBe(false);
  });
});
