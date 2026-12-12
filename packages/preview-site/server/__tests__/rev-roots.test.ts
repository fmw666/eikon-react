/**
 * Everything that changes a preview build's output must feed the build
 * key. A root missing from these lists means an edit there keeps serving
 * the stale cached bundle under the old hash.
 */

import { existsSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  ENGINE_REV_ROOTS,
  REV_ROOTS,
  TEMPLATE_REACT_DIR,
  UI_SNAPSHOTS_ROOT,
} from '../builder-paths';

describe('build-key source roots', () => {
  it('cover the template and the ui snapshots (live) and the strip engine (per process)', () => {
    expect(REV_ROOTS).toEqual([TEMPLATE_REACT_DIR, UI_SNAPSHOTS_ROOT]);
    expect(ENGINE_REV_ROOTS.map((p) => path.basename(path.dirname(p)))).toEqual([
      'create-eikon-react',
    ]);
  });

  it('point at directories that exist', () => {
    for (const root of [...REV_ROOTS, ...ENGINE_REV_ROOTS]) {
      expect(existsSync(root), root).toBe(true);
    }
    expect(existsSync(path.join(ENGINE_REV_ROOTS[0]!, 'strip-features.ts'))).toBe(true);
  });
});
