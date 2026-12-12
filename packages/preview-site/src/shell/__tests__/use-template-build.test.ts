/**
 * @file use-template-build.test.ts
 * @description Failure-path coverage for the build orchestration hook:
 * a failed status poll must not strand the overlay on 'building', a
 * `missing` hash (server restarted / evicted) must trigger a re-POST, and
 * a non-2xx `/api/build` must surface its server message.
 */

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useTemplateBuild } from '../hooks/useTemplateBuild';
import { useUiStore } from '../store';
import type { BuildInputs } from '../preview-frame/build-inputs';

const INPUTS: BuildInputs = {
  platform: 'web',
  supabase: true,
  pm: 'pnpm',
  design: 'default',
  layout: 'stacked',
  ui: 'animate-ui',
  toastPosition: 'top-right',
};
const HASH = 'abcdef012345';

type Reply = { status?: number; body: unknown };

function json(reply: Reply): Response {
  const text =
    typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body);
  return new Response(text, { status: reply.status ?? 200 });
}

/** Route fetches to per-endpoint reply queues (last reply repeats). */
function mockServer(routes: { build: Reply[]; status: Reply[] }) {
  const calls = { build: 0, status: 0 };
  const take = (q: Reply[], i: number): Reply => q[Math.min(i, q.length - 1)]!;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.startsWith('/api/build-status')) {
        return json(take(routes.status, calls.status++));
      }
      return json(take(routes.build, calls.build++));
    })
  );
  return calls;
}

function mount() {
  return renderHook(() =>
    useTemplateBuild({
      buildInputs: INPUTS,
      buildUi: INPUTS.ui,
      templateRev: 'rev',
      iframeRef: { current: null },
    })
  );
}

async function flush(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useTemplateBuild failure paths', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    useUiStore.setState({ buildStatus: 'idle', buildError: null, currentHash: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps polling through transient status failures, then adopts ready', async () => {
    const calls = mockServer({
      build: [{ body: { hash: HASH, status: 'building' } }],
      status: [
        { status: 502, body: 'bad gateway' },
        { status: 502, body: 'bad gateway' },
        { body: { hash: HASH, status: 'ready' } },
      ],
    });
    const { result } = mount();
    await flush(20_000);
    expect(calls.status).toBe(3);
    expect(useUiStore.getState().buildStatus).toBe('ready');
    expect(result.current.lastReadyHash).toBe(HASH);
  });

  it('gives up with an error after repeated status failures', async () => {
    mockServer({
      build: [{ body: { hash: HASH, status: 'building' } }],
      status: [{ status: 503, body: 'down' }],
    });
    mount();
    await flush(60_000);
    const s = useUiStore.getState();
    expect(s.buildStatus).toBe('error');
    expect(s.buildError).toMatch(/503/);
  });

  it('re-POSTs /api/build when the server reports the hash missing', async () => {
    const calls = mockServer({
      build: [
        { body: { hash: HASH, status: 'building' } },
        { body: { hash: HASH, status: 'ready' } },
      ],
      status: [{ body: { hash: HASH, status: 'missing' } }],
    });
    mount();
    await flush(5_000);
    expect(calls.build).toBe(2);
    expect(useUiStore.getState().buildStatus).toBe('ready');
  });

  it('surfaces the server message of a rejected /api/build', async () => {
    mockServer({
      build: [{ status: 400, body: 'invalid value for "ui"' }],
      status: [],
    });
    mount();
    await flush(100);
    const s = useUiStore.getState();
    expect(s.buildStatus).toBe('error');
    expect(s.buildError).toContain('invalid value for "ui"');
  });
});
