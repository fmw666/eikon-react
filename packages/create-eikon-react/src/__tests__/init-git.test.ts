/**
 * @file init-git.test.ts
 * @description `initGit` against a real temp dir and the host's `git`.
 * Regression fence for the Windows bug where git was spawned through a
 * shell: Node joins argv with spaces under `shell: true`, so the commit
 * message `chore: scaffold via create-eikon-react` was split into `-m
 * chore:` plus three bogus pathspecs and the initial commit never landed.
 */

// =================================================================================================
// Imports
// =================================================================================================

import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { INITIAL_COMMIT_MESSAGE, initGit } from '../init-git.js';

// =================================================================================================
// Helpers
// =================================================================================================

function hasGit(): boolean {
  try {
    execFileSync('git', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

// A deterministic identity so the commit doesn't depend on the host's
// global git config (CI runners usually have none).
const IDENTITY_ENV = {
  GIT_AUTHOR_NAME: 'eikon-test',
  GIT_AUTHOR_EMAIL: 'eikon-test@example.invalid',
  GIT_COMMITTER_NAME: 'eikon-test',
  GIT_COMMITTER_EMAIL: 'eikon-test@example.invalid',
} as const;

// =================================================================================================
// Tests
// =================================================================================================

describe.skipIf(!hasGit())('initGit', () => {
  let dir: string;
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'eikon-init-git-'));
    for (const [k, v] of Object.entries(IDENTITY_ENV)) {
      savedEnv[k] = process.env[k];
      process.env[k] = v;
    }
  });

  afterEach(async () => {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await rm(dir, { recursive: true, force: true });
  });

  it('creates the initial commit with the full, unsplit message', async () => {
    await writeFile(path.join(dir, 'README.md'), '# app\n', 'utf8');

    const result = await initGit(dir);

    expect(result.commitWarning).toBeNull();
    const subject = execFileSync('git', ['log', '-1', '--format=%s'], {
      cwd: dir,
      encoding: 'utf8',
    }).trim();
    expect(subject).toBe(INITIAL_COMMIT_MESSAGE);
  });
});
