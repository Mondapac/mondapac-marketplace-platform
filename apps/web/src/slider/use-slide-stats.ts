'use client';

import { useEffect, type RefObject } from 'react';
import { privacyControlOn } from '../storefront/showcase-stats.ts';
import { createSliderReporter, PHONE_QUERY, type SliderEvent } from '../storefront/slider-stats.ts';

// Counts how often each slide of a slider is seen and clicked (slider PR 4.1), without changing
// what the slider draws. Seen: once per slide and page view, when half of the slide has been on
// screen (a slide scrolled out of its track, or on a part of the page not reached, is not seen).
// Clicked: the slide's link, by the main button (a ctrl or cmd click too) or the middle one (a link
// opened in a new tab). Every slide element carries `data-slide-id`. Only a public page counts: a
// preview passes `enabled: false`.

let reporter: ReturnType<typeof createSliderReporter> | null = null;
function report(event: SliderEvent) {
  if (typeof window === 'undefined') return;
  reporter ??= createSliderReporter((path, init) => fetch(path, init), {
    privacyControl: privacyControlOn(window.navigator as { globalPrivacyControl?: unknown }),
    device: () =>
      typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches
        ? 'phone'
        : 'desktop',
  });
  reporter.report(event);
}

const slideOf = (target: EventTarget | null): string | null => {
  const element = target as Element | null;
  if (!element?.closest?.('a[href]')) return null;
  return element.closest('[data-slide-id]')?.getAttribute('data-slide-id') ?? null;
};

/** Watches the slides inside `box` (the slider's track) for the slider `sliderId`. */
export function useSlideStats(
  sliderId: string,
  box: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  useEffect(() => {
    const root = box.current;
    if (!enabled || root === null) return;
    const seen = new Set<string>();
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              for (const entry of entries) {
                if (!entry.isIntersecting || entry.intersectionRatio < 0.5) continue;
                const slideId = entry.target.getAttribute('data-slide-id');
                if (slideId === null || seen.has(slideId)) continue;
                seen.add(slideId);
                report({ sliderId, slideId, type: 'impression' });
                observer?.unobserve(entry.target);
              }
            },
            { threshold: 0.5 },
          );
    for (const slide of root.querySelectorAll('[data-slide-id]')) observer?.observe(slide);
    const clicked = (event: MouseEvent) => {
      if (event.type === 'auxclick' && event.button !== 1) return;
      const slideId = slideOf(event.target);
      if (slideId !== null) report({ sliderId, slideId, type: 'click' });
    };
    root.addEventListener('click', clicked, true);
    root.addEventListener('auxclick', clicked, true);
    return () => {
      observer?.disconnect();
      root.removeEventListener('click', clicked, true);
      root.removeEventListener('auxclick', clicked, true);
    };
  }, [sliderId, box, enabled]);
}
