import type { ImageCrop } from '../../categories/image-prepare.ts';
import type { PictureFocus } from './slider-types.ts';

// The part of a picture an admin keeps before it is sent, and the point that stays in view (slider
// PR 2.2). The library stores a slide picture as a wide 8:3 one (and a phone picture as a tall 4:5
// one), cut from the centre of what it gets, and the picture of a picture-only popup as it is,
// between a square and 4:3: the frame here has that shape, so what the admin sees is what is
// stored. Pure.

interface ShapeRule {
  /** Width by height: a picture between the two keeps its own shape. */
  readonly least: number;
  readonly most: number;
  /** The library refuses a smaller part, in pixels (`sharp-slide-image-processor.ts` in the API). */
  readonly minWidth: number;
  readonly minHeight?: number;
}

/**
 * Each stored shape. `tall` is a slide's phone picture, sent as the wide sizes too; `popup` and
 * `popup-phone` are the two pictures of a picture-only popup, each sent by itself; `side` is the tall
 * picture beside a sign-up form, stored as `popup-phone` is.
 */
export const CROP_SHAPES = {
  wide: { least: 8 / 3, most: 8 / 3, minWidth: 960 },
  tall: { least: 4 / 5, most: 4 / 5, minWidth: 960 },
  popup: { least: 1, most: 4 / 3, minWidth: 800 },
  'popup-phone': { least: 4 / 5, most: 4 / 5, minWidth: 640, minHeight: 800 },
  side: { least: 4 / 5, most: 4 / 5, minWidth: 640, minHeight: 800 },
} as const satisfies Record<string, ShapeRule>;
export type CropShape = keyof typeof CROP_SHAPES;
/** Whether the shape is a phone's, which the window and its help say. */
export const isPhoneShape = (shape: CropShape): boolean =>
  shape === 'tall' || shape === 'popup-phone';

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
  const { least, most } = CROP_SHAPES[shape];
  const ratio = clamp(own, least, most);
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

/** Whether the library would refuse a part of this size. */
export function tooSmallToSend(
  size: { readonly width: number; readonly height: number },
  shape: CropShape,
): boolean {
  const { minWidth, minHeight = 0 }: ShapeRule = CROP_SHAPES[shape];
  return size.width < minWidth || size.height < minHeight;
}

/** A point in whole percent inside the picture. */
export const focusAt = (x: number, y: number): PictureFocus => ({
  x: clamp(Math.round(x), 0, 100),
  y: clamp(Math.round(y), 0, 100),
});

/** The CSS `object-position` of a focus: the same point stays in view whatever the frame. */
export const objectPosition = (focus: PictureFocus): string => `${focus.x}% ${focus.y}%`;
