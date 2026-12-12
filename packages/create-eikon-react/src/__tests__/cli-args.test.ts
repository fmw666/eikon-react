/**
 * @file cli-args.test.ts
 * @description argv grammar: flags, `--pm`, variant flags in both forms,
 * and the usage errors that replaced silent drops (invalid `--pm`, a
 * variant flag with no value, a stray second positional).
 */

// =================================================================================================
// Imports
// =================================================================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatHelp, parseArgs } from '../cli-args.js';

// =================================================================================================
// Helpers
// =================================================================================================

class ExitCalled extends Error {
  constructor(readonly code: number | undefined) {
    super(`process.exit(${code})`);
  }
}

// =================================================================================================
// Tests
// =================================================================================================

describe('parseArgs', () => {
  let errors: string[];

  beforeEach(() => {
    errors = [];
    vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new ExitCalled(typeof code === 'number' ? code : undefined);
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.join(' '));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses name, booleans, --pm and both variant forms', () => {
    const out = parseArgs([
      'my-app',
      '--yes',
      '--no-supabase',
      '--pm',
      'npm',
      '--design',
      'linear',
      '--toast-position=bottom-center',
      '--no-git',
    ]);
    expect(out).toEqual({
      name: 'my-app',
      yes: true,
      supabase: false,
      pm: 'npm',
      git: false,
      variants: { design: 'linear', toastPosition: 'bottom-center' },
    });
  });

  it('accepts --pm=<value>', () => {
    expect(parseArgs(['--pm=bun']).pm).toBe('bun');
  });

  it('records an unknown variant value for resolveVariants to warn about', () => {
    expect(parseArgs(['--ui', 'mui']).variants).toEqual({ ui: 'mui' });
  });

  it('recognises --help and -h', () => {
    expect(parseArgs(['--help']).help).toBe(true);
    expect(parseArgs(['-h']).help).toBe(true);
  });

  it('rejects an unsupported --pm value instead of silently using pnpm', () => {
    expect(() => parseArgs(['app', '--pm', 'yarn'])).toThrow(ExitCalled);
    expect(errors.join('\n')).toContain('Invalid --pm value: yarn');
  });

  it('rejects --pm with no value', () => {
    expect(() => parseArgs(['--pm'])).toThrow(ExitCalled);
    expect(errors.join('\n')).toContain('(missing)');
  });

  it('rejects a variant flag followed by another flag instead of eating it', () => {
    // Previously `--layout` was skipped as the value of `--design` and
    // `sidebar` became the project name.
    expect(() => parseArgs(['--design', '--layout', 'sidebar'])).toThrow(ExitCalled);
    expect(errors.join('\n')).toContain('Missing value for --design');
  });

  it('rejects an empty --flag= value', () => {
    expect(() => parseArgs(['--ui='])).toThrow(ExitCalled);
  });

  it('rejects a second positional instead of dropping it', () => {
    expect(() => parseArgs(['my', 'app'])).toThrow(ExitCalled);
    expect(errors.join('\n')).toContain('Unexpected extra argument: app');
  });

  it('suggests the closest flag for a typo', () => {
    expect(() => parseArgs(['--platfrom=mobile'])).toThrow(ExitCalled);
    expect(errors.join('\n')).toContain('--platform');
  });
});

describe('formatHelp', () => {
  it('lists every option and the variant values it is given', () => {
    const help = formatHelp({
      platform: ['web', 'desktop'],
      design: ['default'],
      layout: ['stacked'],
      ui: ['custom', 'shadcn'],
      toastPosition: ['top-right'],
    });
    for (const needle of [
      '--yes',
      '--supabase',
      '--pm <pnpm|npm|bun>',
      '--install',
      '--git',
      '--help',
      '--platform <value>',
      'web, desktop',
      '--toast-position <value>',
      'custom, shadcn',
    ]) {
      expect(help).toContain(needle);
    }
  });
});
