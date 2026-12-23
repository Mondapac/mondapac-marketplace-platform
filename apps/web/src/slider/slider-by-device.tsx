import type { ReactNode } from 'react';
import type { SliderView } from '../storefront/types.ts';

// A slider whose slides are for phones only or wide screens only (slider PR 3.1). The site has
// no screen size on the server, so such a slider is drawn twice: once with the slides a phone
// shows and once with those a wide screen shows, and the CSS (globals.css, `.slider-phone` and
// `.slider-wide`) hides the copy that does not fit, at the phone edge (700px). Each copy is a whole
// carousel with its own count and dots, so nothing jumps after the script starts, and it works
// without JavaScript. A slider with no such slide is drawn once, as before.

export function SliderByDevice({
  slider,
  draw,
}: {
  readonly slider: SliderView;
  /** `first`: the copy that may open the page (loads its first picture at once). */
  readonly draw: (slider: SliderView, first: boolean) => ReactNode;
}) {
  if (slider.slides.every((slide) => slide.device === undefined)) return draw(slider, true);
  const phone = slider.slides.filter((slide) => slide.device !== 'desktop');
  const wide = slider.slides.filter((slide) => slide.device !== 'phone');
  return (
    <>
      {phone.length === 0 ? null : (
        <div className="slider-phone">{draw({ ...slider, slides: phone }, true)}</div>
      )}
      {wide.length === 0 ? null : (
        <div className="slider-wide">{draw({ ...slider, slides: wide }, phone.length === 0)}</div>
      )}
    </>
  );
}
