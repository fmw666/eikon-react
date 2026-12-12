import { describe, expect, it } from 'vitest';

import { drainBuilds, waitForBuild } from '../builder';
import { runBuildGated } from '../builder-run';

describe('build shutdown drain', () => {
  it('resolves immediately for a hash with no build in flight', async () => {
    await expect(waitForBuild('0123456789ab')).resolves.toBeUndefined();
  });

  it('refuses new builds once draining has started', async () => {
    await drainBuilds();
    await expect(runBuildGated('0123456789ab', 'custom')).rejects.toThrow(
      /shutting down/
    );
  });
});
