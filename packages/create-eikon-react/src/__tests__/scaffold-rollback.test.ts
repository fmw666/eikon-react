/**
 * @file scaffold-rollback.test.ts
 * @description A scaffold that fails while writing the project must not
 * leave a half-stripped tree behind in a directory the CLI owns, and must
 * never delete anything from a directory the user already had files in.
 * The failure is forced with a template dir that has no `package.json`
 * (copyTemplate rewrites it, so it throws right after the copy).
 */

// =================================================================================================
// Imports
// =================================================================================================

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { DEFAULT_VARIANTS } from '../strip-features.js';
import { inspectTarget, scaffold, type CliOptions } from '../scaffold.js';

// =================================================================================================
// Fixtures
// =================================================================================================

let work: string;
let brokenTemplate: string;

function optionsFor(targetDir: string): CliOptions {
  return {
    targetDir,
    projectName: 'app',
    packageManager: 'pnpm',
    features: { supabase: false },
    variants: { ...DEFAULT_VARIANTS },
    installDeps: false,
    initGit: false,
  };
}

beforeEach(async () => {
  work = await mkdtemp(path.join(tmpdir(), 'eikon-rollback-'));
  brokenTemplate = path.join(work, 'template');
  await mkdir(path.join(brokenTemplate, 'src'), { recursive: true });
  await writeFile(path.join(brokenTemplate, 'src', 'main.tsx'), 'export {};\n');
  // No package.json → copyTemplate throws after copying the tree.
});

afterEach(async () => {
  await rm(work, { recursive: true, force: true });
});

// =================================================================================================
// Tests
// =================================================================================================

describe('inspectTarget', () => {
  it('distinguishes missing, empty and non-empty directories', async () => {
    const dir = path.join(work, 'x');
    expect(await inspectTarget(dir)).toBe('missing');
    await mkdir(dir);
    expect(await inspectTarget(dir)).toBe('empty');
    await writeFile(path.join(dir, 'f'), '');
    expect(await inspectTarget(dir)).toBe('non-empty');
  });
});

describe('scaffold rollback on failure', () => {
  it('removes a target directory it created', async () => {
    const target = path.join(work, 'fresh');
    await expect(scaffold(optionsFor(target), brokenTemplate)).rejects.toThrow();
    expect(existsSync(target)).toBe(false);
  });

  it('empties a target directory that was empty, keeping the directory', async () => {
    const target = path.join(work, 'empty');
    await mkdir(target);
    await expect(scaffold(optionsFor(target), brokenTemplate)).rejects.toThrow();
    expect(await readdir(target)).toEqual([]);
  });

  it('leaves a non-empty merge target untouched', async () => {
    const target = path.join(work, 'existing');
    await mkdir(target);
    await writeFile(path.join(target, 'notes.txt'), 'mine\n');
    await expect(scaffold(optionsFor(target), brokenTemplate)).rejects.toThrow();
    expect(existsSync(path.join(target, 'notes.txt'))).toBe(true);
  });
});
