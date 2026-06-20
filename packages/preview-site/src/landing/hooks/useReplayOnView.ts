/**
 * @file useReplayOnView.ts
 * @description Restart a CSS animation every time its element (re)enters the
 * viewport — scrolling either direction.
 *
 * Why
 * ---
 * A `…s infinite` CSS animation runs on its own clock from first paint, so by
 * the time a below-fold element scrolls into view its sweep is mid-cycle (or a
 * one-shot has long since finished off-screen). The visitor never sees the
 * animation "start". This hook gives every arrival a fresh play: an
 * IntersectionObserver bumps a monotonic `replayKey` whenever the target
 * crosses from off-screen → on-screen, and the consumer spreads that key onto
 * the animated node (`key={replayKey}`) so React remounts it and the browser
 * runs the keyframes from 0% again. Leaving the viewport re-arms the next
 * replay, so scrolling back up re-triggers it too.
 *
 * Usage
 * -----
 *   const { ref, replayKey } = useReplayOnView<HTMLQuoteElement>();
 *   <blockquote ref={ref}>
 *     <span key={replayKey} className="[animation:my-shimmer_10s]">…</span>
 *   </blockquote>
 *
 * Notes
 * -----
 * - Observe a NON-3D-transformed element. Like any IntersectionObserver, the
 *   callback never fires for a target inside a `perspective()` / `rotateX/Y`
 *   (`matrix3d`) subtree, so the key would never advance. Plain 2D
 *   scale/translate (e.g. the `eikon-reveal-*` wrappers) is fine.
 * - No-IO fallback: if IntersectionObserver is unavailable the key stays `0`,
 *   so the node keeps whatever single play it has on first mount.
 * - Reduced motion is the animated node's concern (e.g.
 *   `motion-reduce:[animation:none]`), not this hook's — it only schedules
 *   restarts, it does not decide whether motion is allowed.
 */

import { useEffect, useRef, useState, type RefObject } from 'react';

interface ReplayOnView<T extends HTMLElement> {
  /** Attach to the element whose viewport entry should drive the replay. */
  ref: RefObject<T | null>;
  /** Monotonic counter; spread as `key` onto the animated node to restart it. */
  replayKey: number;
}

/**
 * Bumps `replayKey` each time `ref`'s element crosses `threshold` of the
 * viewport from off-screen → on-screen. `threshold` is the fraction of the
 * element that must be visible to count as "arrived" (default 0.5).
 */
export function useReplayOnView<T extends HTMLElement = HTMLElement>(
  threshold = 0.5
): ReplayOnView<T> {
  const ref = useRef<T | null>(null);
  const [replayKey, setReplayKey] = useState(0);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    // Track on/off-screen ourselves so we only restart on the off→on edge,
    // not on every threshold-straddling callback while it sits in view.
    let onScreen = false;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            if (!onScreen) {
              onScreen = true;
              setReplayKey((k) => k + 1);
            }
          } else {
            onScreen = false; // re-arm for the next entry (scroll up or down)
          }
        }
      },
      { threshold }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [threshold]);

  return { ref, replayKey };
}
