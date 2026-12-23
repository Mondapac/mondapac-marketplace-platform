import type { ImageCrop } from '../../categories/image-prepare.ts';
import type { PictureFocus } from './slider-types.ts';

// The part of a picture an admin keeps before it is sent, and the point that stays in view (slider
// PR 2.2). The library stores a slide picture as a wide 8:3 one (and a phone picture as a tall 4:5
// one), cut from the centre of what it gets: the frame here has that shape, so what the admin sees
// is what is stored. Pure.

/** Width by height of each stored shape (`sharp-slide-image-processor.ts` in the API). */
export const CROP_SHAPES = { wide: 8 / 3, tall: 4 / 5 } as const;
export type CropShape = keyof typeof CROP_SHAPES;

/** The library refuses a picture narrower than this, a phone picture too (it is sent as both). */
export const MIN_SENT_WIDTH = 960;
/** The smallest frame, as a part of the largest one. */
export const MIN_FRAME_SCALE = 0.3;

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));

/** The largest frame of the shape inside a picture, in fractions of its width and height. */
export function largestFrame(
  width: number,
  height: number,
  shape: CropShape,
): { readonly width: number; readonly height: number } {
  const own = width / height;
  const ratio = CROP_SHAPES[shape];
  return own > ratio ? { width: ratio / own, height: 1 } : { width: 1, height: own / ratio };
}

/** `crop` moved by a part of the picture, never past its edges. */
export function movedCrop(crop: ImageCrop, dx: number, dy: number): ImageCrop {
  return {
    ...crop,
    x: clamp(crop.x + dx, 0, 1 - crop.width),
    y: clamp(crop.y + dy, 0, 1 - crop.height),
  };
}

/**
 * The frame at `scale` of the largest one, around the middle of `around` (the centre of the
 * picture without it), inside the picture.
 */
export function scaledCrop(
  width: number,
  height: number,
  shape: CropShape,
  scale: number,
  around?: ImageCrop,
): ImageCrop {
  const largest = largestFrame(width, height, shape);
  const factor = clamp(scale, MIN_FRAME_SCALE, 1);
  const w = largest.width * factor;
  const h = largest.height * factor;
  const cx = around === undefined ? 0.5 : around.x + around.width / 2;
  const cy = around === undefined ? 0.5 : around.y + around.height / 2;
  return movedCrop({ x: cx - w / 2, y: cy - h / 2, width: w, height: h }, 0, 0);
}

/** The size in pixels of the part kept. */
export const croppedSize = (
  crop: ImageCrop,
  width: number,
  height: number,
): { readonly width: number; readonly height: number } => ({
  width: Math.round(crop.width * width),
  height: Math.round(crop.height * height),
});

/** A point in whole percent inside the picture. */
export const focusAt = (x: number, y: number): PictureFocus => ({
  x: clamp(Math.round(x), 0, 100),
  y: clamp(Math.round(y), 0, 100),
});

/** The CSS `object-position` of a focus: the same point stays in view whatever the frame. */
export const objectPosition = (focus: PictureFocus): string => `${focus.x}% ${focus.y}%`;
