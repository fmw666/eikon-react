import { spawnCollectStderr } from './spawn-collect';

async function exec(
  cmd: string,
  args: string[],
  cwd: string
): Promise<{ stderr: string }> {
  // No shell: `git` is a real executable on every platform, and a shell
  // would split the space-containing commit message on Windows.
  const { code, stderr } = await spawnCollectStderr(cmd, args, cwd);
  if (code === 0) return { stderr };
  // git errors are short — a terse one-line tail (last 5 lines, ` / `
  // separated) is enough to point the user at the cause.
  const trimmed = stderr.trim();
  const tail = trimmed
    ? `: ${trimmed.split(/\r?\n/).slice(-5).join(' / ')}`
    : '';
  throw new Error(`${cmd} ${args.join(' ')} exited with code ${code}${tail}`);
}

export interface InitGitResult {
  /** Reason `git commit` couldn't complete (missing identity, hooks, etc.) — null on success. */
  commitWarning: string | null;
}

/** Commit message of the scaffold's initial commit. */
export const INITIAL_COMMIT_MESSAGE = 'chore: scaffold via create-eikon-react';

/**
 * `git init` + an initial commit in `cwd`. Throws when `git init` itself
 * fails (git missing, etc.); a failed commit is reported via
 * `commitWarning` instead because the repo is still usable.
 */
export async function initGit(cwd: string): Promise<InitGitResult> {
  await exec('git', ['init', '-q'], cwd);
  try {
    await exec('git', ['add', '-A'], cwd);
    await exec(
      'git',
      ['commit', '-q', '-m', INITIAL_COMMIT_MESSAGE],
      cwd
    );
    return { commitWarning: null };
  } catch (err) {
    // The repo is initialised but the initial commit didn't land. Common
    // cause is a missing user.email / user.name on the host. We surface
    // the actual error rather than swallowing it so the user can fix it
    // and run `git commit` themselves — `initGit` never aborts scaffold.
    return { commitWarning: String(err) };
  }
}
