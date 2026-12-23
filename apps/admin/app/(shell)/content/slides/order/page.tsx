import { redirect } from 'next/navigation';

/**
 * CMS › Slides was retired when its slides moved into sliders (slider PR 1.4): every Slides
 * address opens CMS › Sliders, where Home top and the other moved sliders are.
 */
export default function RetiredSlidesPage(): never {
  redirect('/content/sliders');
}
