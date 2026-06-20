/**
 * @file usePauseOffscreen.ts
 * @description Pause a subtree's CSS animations while it's scrolled out of
 * view, so ambient infinite loops (shimmers, drifts, breathes) don't keep the
 * compositor / main thread busy for sections the visitor isn't looking at —
 * a small battery/thermal win on a page people often leave open.
 *
 * Why not content-visibility: `content-visibility: auto` skips off-screen
 * PAINT but does NOT pause the animation timeline — measured directly, a
 * footer shimmer kept advancing (~700ms/700ms) while fully off-screen. This
 * toggles a `data-eikon-paused` attribute that the CSS in effects.css turns
 * into `animation-play-state: paused` across the subtree (incl. pseudos),
 * which is the only thing that actually halts the animation.
 *
 * Observe a NON-3D-transformed element: IntersectionObserver never fires for
 * a target inside a `perspective()` / `rotateX/Y` (matrix3d) subtree (see
 * use-in-view.ts). Section roots are safe; inner 3D children are still paused
 * via the CSS descendant cascade.
 *
 * FAIL-OPEN: no attribute is set until the observer's first callback, so
 * animations run by default — the worst case is a brief off-screen run, never
 * a frozen on-screen section. `rootMargin` resumes a section slightly before
 * it scrolls back into view so the visitor never catches a paused frame.
 */

import { useEffect, useRef, type RefObject } from 'react';

/**
 * Toggle `data-eikon-paused` on `ref`'s element based on viewport visibility.
 * Pass an existing ref (e.g. a section that already has one) or omit to get a
 * fresh ref back to spread onto the element.
 */
export function usePauseOffscreen<T extends HTMLElement = HTMLElement>(
  provided?: RefObject<T | null>,
  rootMargin = '200px'
): RefObject<T | null> {
  const internal = useRef<T | null>(null);
  const ref = provided ?? internal;

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          el.setAttribute(
            'data-eikon-paused',
            entry.isIntersecting ? 'false' : 'true'
          );
        }
      },
      { rootMargin }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, rootMargin]);

  return ref;
}
