/**
 * An invalidation that lands while `getTemplateRev` is still walking the
 * tree must not let that (pre-edit) walk publish its result into the
 * cache — otherwise every later build keeps using the stale rev until the
 * next edit happens to arrive.
 */

import { afterEach, describe, expect, it } from 'vitest';

import {
  __fingerprintTestHooks,
  getTemplateRev,
  invalidateTemplateRev,
} from '../fingerprint';

function deferred(): { promise: Promise<string>; resolve: (v: string) => void } {
  let resolve!: (v: string) => void;
  const promise = new Promise<string>((r) => (resolve = r));
  return { promise, resolve };
}

describe('getTemplateRev invalidation race', () => {
  afterEach(() => {
    __fingerprintTestHooks.setCompute(null);
    invalidateTemplateRev();
  });

  it('does not cache a rev computed before an invalidation', async () => {
    invalidateTemplateRev();
    const walks: Array<ReturnType<typeof deferred>> = [];
    __fingerprintTestHooks.setCompute(() => {
      const d = deferred();
      walks.push(d);
      return d.promise;
    });

    // A walk starts and reads the pre-edit tree...
    const stale = getTemplateRev('/tpl');
    expect(walks).toHaveLength(1);
    // ...the watcher invalidates while it is still in flight...
    invalidateTemplateRev();
    walks[0]!.resolve('rev-before-edit');
    expect(await stale).toBe('rev-before-edit');

    // ...so the next caller must start a fresh walk instead of reading
    // the stale value back out of the cache.
    const fresh = getTemplateRev('/tpl');
    expect(walks).toHaveLength(2);
    walks[1]!.resolve('rev-after-edit');
    expect(await fresh).toBe('rev-after-edit');
    expect(await getTemplateRev('/tpl')).toBe('rev-after-edit');
    expect(walks).toHaveLength(2);
  });

  it('shares one walk between concurrent callers', async () => {
    invalidateTemplateRev();
    let calls = 0;
    __fingerprintTestHooks.setCompute(async () => {
      calls += 1;
      return 'rev';
    });
    const [a, b] = await Promise.all([
      getTemplateRev('/tpl'),
      getTemplateRev('/tpl'),
    ]);
    expect([a, b]).toEqual(['rev', 'rev']);
    expect(calls).toBe(1);
  });
});
