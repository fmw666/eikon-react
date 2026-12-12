/**
 * @file preview-messaging.test.ts
 * @description The shell ↔ iframe bridge: variant pushes must be pinned
 * to our own origin (never `'*'`), only a well-formed `preview-ready`
 * message from the current iframe counts, and the sub-route snapshot only
 * accepts real `/preview/<12-hex>/` paths.
 */

import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { usePreviewMessaging } from '../hooks/usePreviewMessaging';
import { readIframeSubUrl } from '../preview-frame/iframe-utils';
import { useUiStore } from '../store';

const VARIANTS = {
  design: 'apple',
  ui: 'shadcn',
  layout: 'sidebar',
  toastPosition: 'top-right',
};

function fakeIframe() {
  const contentWindow = { postMessage: vi.fn() };
  return {
    contentWindow,
    ref: { current: { contentWindow } as unknown as HTMLIFrameElement },
  };
}

describe('usePreviewMessaging', () => {
  it('pushes runtime variants to our own origin only', () => {
    const { contentWindow, ref } = fakeIframe();
    renderHook(() =>
      usePreviewMessaging({
        iframeRef: ref,
        lastReadyHash: null,
        runtimeVariants: VARIANTS,
      })
    );
    expect(contentWindow.postMessage).toHaveBeenCalledWith(
      { type: 'eikon:set-variant', ...VARIANTS },
      window.location.origin
    );
    for (const call of contentWindow.postMessage.mock.calls) {
      expect(call[1]).not.toBe('*');
    }
  });

  it('ignores malformed or foreign ready messages', () => {
    const { contentWindow, ref } = fakeIframe();
    useUiStore.setState({ iframeReadyHash: null });
    renderHook(() =>
      usePreviewMessaging({
        iframeRef: ref,
        lastReadyHash: 'abcdef012345',
        runtimeVariants: VARIANTS,
      })
    );
    const send = (data: unknown, source: unknown, origin = window.location.origin) =>
      act(() => {
        window.dispatchEvent(
          new MessageEvent('message', { data, origin, source: source as Window })
        );
      });

    send('eikon:preview-ready', contentWindow); // not an object
    send(null, contentWindow);
    send({ type: 'eikon:preview-ready' }, {}); // not our iframe
    send({ type: 'eikon:preview-ready' }, contentWindow, 'https://evil.example');
    expect(useUiStore.getState().iframeReadyHash).toBeNull();

    send({ type: 'eikon:preview-ready' }, contentWindow);
    expect(useUiStore.getState().iframeReadyHash).toBe('abcdef012345');
  });
});

describe('readIframeSubUrl', () => {
  const at = (pathname: string, search = '', hash = '') =>
    readIframeSubUrl({
      contentWindow: { location: { pathname, search, hash } },
    } as unknown as HTMLIFrameElement);

  it('returns the in-template route under a real preview hash', () => {
    expect(at('/preview/abcdef012345/counter', '?a=1', '#x')).toBe('counter?a=1#x');
    expect(at('/preview/abcdef012345/')).toBe('');
    expect(at('/preview/abcdef012345')).toBe('');
  });

  it('rejects paths that are not a 12-hex preview prefix', () => {
    expect(at('/preview/abcdef/counter')).toBe('');
    expect(at('/preview/abcdef0123456789/counter')).toBe('');
    expect(at('/elsewhere/counter')).toBe('');
  });
});
