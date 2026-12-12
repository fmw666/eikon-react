import { describe, expect, it, vi } from 'vitest';

const viteBuild = vi.hoisted(() => vi.fn());
vi.mock('vite', () => ({ build: viteBuild }));

const { BuildTimeoutError, runViteBuild } = await import('../vite-runner');

describe('runViteBuild (in-process fallback)', () => {
  it('rejects with the abort reason when the signal fires', async () => {
    viteBuild.mockReturnValue(new Promise(() => undefined)); // never settles
    const ctrl = new AbortController();
    const run = runViteBuild({}, 'abcdef012345', ctrl.signal);
    ctrl.abort(new BuildTimeoutError('abcdef012345', 1000));
    await expect(run).rejects.toBeInstanceOf(BuildTimeoutError);
  });

  it('does not start a build when already aborted', async () => {
    viteBuild.mockClear();
    const ctrl = new AbortController();
    ctrl.abort(new Error('stop'));
    await expect(runViteBuild({}, 'abcdef012345', ctrl.signal)).rejects.toThrow('stop');
    expect(viteBuild).not.toHaveBeenCalled();
  });

  it('resolves when the build resolves', async () => {
    viteBuild.mockResolvedValue({});
    await expect(
      runViteBuild({}, 'abcdef012345', new AbortController().signal)
    ).resolves.toBeUndefined();
  });
});
