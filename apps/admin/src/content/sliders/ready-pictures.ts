/// <reference types="next/image-types/global" />
import apple from './ready-pictures/apple.jpg';
import banana from './ready-pictures/banana.jpg';
import bread from './ready-pictures/bread.jpg';
import cheese from './ready-pictures/cheese.jpg';
import chicken from './ready-pictures/chicken.jpg';
import coconut from './ready-pictures/coconut.jpg';
import egg from './ready-pictures/egg.jpg';
import fruits from './ready-pictures/fruits.jpg';
import meat from './ready-pictures/meat.jpg';
import orange from './ready-pictures/orange.jpg';
import salmon from './ready-pictures/salmon.jpg';
import watermelon from './ready-pictures/watermelon.jpg';

// The ready-made pictures of the buyer site (apps/web/public/placeholders), copied here: a panel
// never imports from another app and its content policy lets a picture come from itself only.

const FILES = {
  apple,
  banana,
  bread,
  cheese,
  chicken,
  coconut,
  egg,
  fruits,
  meat,
  orange,
  salmon,
  watermelon,
};
export type ReadyPicture = keyof typeof FILES;
export const READY_PICTURES = Object.keys(FILES) as readonly ReadyPicture[];

export const isReadyPicture = (ref: string): ref is ReadyPicture => Object.hasOwn(FILES, ref);

/** Next.js answers an object for an imported picture; the test and picture tools its address. */
export function readyPictureUrl(ref: ReadyPicture): string {
  const file: { readonly src: string } | string = FILES[ref];
  return typeof file === 'string' ? file : file.src;
}
