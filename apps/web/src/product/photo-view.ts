// The geometry of the lightbox's zoom, without the DOM: a photo fitted around the middle of its
// stage, enlarged `scale` times and moved by (x, y) CSS pixels.

export interface PhotoView {
  /** 1 is the fitted photo. */
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export const FITTED: PhotoView = { scale: 1, x: 0, y: 0 };

/** Sizes in CSS pixels; `area` is what the photo can be seen in, from the middle of the stage. */
export interface PhotoBox {
  /** The fitted photo. */
  readonly width: number;
  readonly height: number;
  readonly area: {
    readonly left: number;
    readonly right: number;
    readonly top: number;
    readonly bottom: number;
  };
}

/** The zoom goes at least this far, also for a small file. */
const LEAST_MAX = 2;
const STEPS = [1, 1.5, 2];
/** A step this close under the largest zoom would look like no step at all. */
const NEAR = 0.9;

/** The largest zoom: a file pixel for each CSS pixel, and at least 200%. */
export function largestScale(fileWidth: number, fittedWidth: number): number {
  return fittedWidth > 0 ? Math.max(LEAST_MAX, fileWidth / fittedWidth) : LEAST_MAX;
}

/** The next step of the zoom buttons in a direction; the scale itself at the last one. */
export function stepScale(scale: number, direction: 1 | -1, max: number): number {
  const steps = [...STEPS.filter((step) => step <= max * NEAR), max];
  const found =
    direction === 1
      ? steps.find((step) => step > scale + 0.01)
      : steps.findLast((step) => step < scale - 0.01);
  return found ?? scale;
}

const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

/** One axis: the photo covers the area, or stays inside it when it is the smaller one. */
function hold(offset: number, size: number, start: number, end: number): number {
  const first = start + size / 2;
  const last = end - size / 2;
  // An area with the stage in its middle keeps a smaller photo there.
  if (size <= end - start && Math.abs(start + end) < 1) return 0;
  return between(Math.min(first, last), offset, Math.max(first, last));
}

/** Keeps the photo from being moved out of the area. */
export function held(view: PhotoView, box: PhotoBox): PhotoView {
  if (view.scale <= 1) return { ...view, x: 0, y: 0 };
  const { left, right, top, bottom } = box.area;
  return {
    scale: view.scale,
    x: hold(view.x, box.width * view.scale, left, right),
    y: hold(view.y, box.height * view.scale, top, bottom),
  };
}

/** Another scale with the point (from the middle of the stage) staying where it is on the screen. */
export function scaledAt(view: PhotoView, scale: number, px: number, py: number): PhotoView {
  const by = scale / view.scale;
  return { scale, x: px - (px - view.x) * by, y: py - (py - view.y) * by };
}

/** The part of the photo in the area, as fractions of the photo: what the mini map frames. */
export function visiblePart(
  view: PhotoView,
  box: PhotoBox,
): {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
} {
  const at = (edge: number, offset: number, size: number) =>
    size > 0 ? between(0, (edge - offset) / size + 0.5, 1) : 0;
  const width = box.width * view.scale;
  const height = box.height * view.scale;
  return {
    left: at(box.area.left, view.x, width),
    right: at(box.area.right, view.x, width),
    top: at(box.area.top, view.y, height),
    bottom: at(box.area.bottom, view.y, height),
  };
}
