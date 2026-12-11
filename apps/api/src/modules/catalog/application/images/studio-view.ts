import {
  isStudioSize,
  type ProductImage,
  type RenditionFormat,
  type StudioChoice,
  type StudioFile,
  type StudioSize,
} from '../ports/product-image.repository';

/**
 * What a panel shows of a photo's studio version (photo studio 1d):
 * - `none`: the studio never ran for it (studio off, or a photo from before); nothing is shown.
 * - `processing`: a job is queued or running; the shop shows the Original until it finishes.
 * - `studio`: the studio version is ready and the shop shows it.
 * - `original-used`: the studio version is ready but the Original was chosen.
 * - `unavailable`: the studio could not make a version (the job failed); the Original is shown.
 */
export type PhotoStudioState = 'none' | 'processing' | 'studio' | 'original-used' | 'unavailable';

export interface PhotoStudioView {
  readonly state: PhotoStudioState;
  readonly choice: StudioChoice;
  /** Quality control warnings (`small | blurry | dark | bright | cut-off | duplicate`); empty when none or not checked. */
  readonly flags: readonly string[];
  /**
   * The background removal of the photo (phase 2d): `removed` when the ready studio version had its
   * background removed, `requested` while the seller's Remove background waits or runs, else `kept`
   * (the photo sits on the white frame with its own background).
   */
  readonly background: 'removed' | 'requested' | 'kept';
  /**
   * Present (true) when an admin forced the Original (photo studio 3c): the studio version cannot
   * be chosen until an admin lifts it. Absent otherwise.
   */
  readonly originalForced?: true;
}

/** The parts of a photo its studio view is made of (a full photo, or one photo of a revision). */
export type StudioViewSource = Pick<ProductImage, 'studio' | 'qualityFlags'>;

export function backgroundOf(image: StudioViewSource): PhotoStudioView['background'] {
  if (image.studio?.cutoutRequested === true) return 'requested';
  return image.studio?.backgroundRemoved === true ? 'removed' : 'kept';
}

export function studioStateOf(image: StudioViewSource): PhotoStudioState {
  const { studio } = image;
  if (studio === undefined) return 'none';
  const ready = studio.files.length > 0;
  if (studio.jobStatus === 'queued' || studio.jobStatus === 'running') {
    // A newer job is running over a ready set: the ready set stays what is shown.
    return ready ? (studio.choice === 'studio' ? 'studio' : 'original-used') : 'processing';
  }
  if (ready) return studio.choice === 'studio' ? 'studio' : 'original-used';
  if (studio.jobStatus === 'failed' || studio.jobStatus === 'done') return 'unavailable';
  return 'none';
}

export function studioViewOf(image: StudioViewSource): PhotoStudioView {
  return {
    state: studioStateOf(image),
    choice: image.studio?.choice ?? 'studio',
    flags: image.qualityFlags ?? [],
    background: backgroundOf(image),
    ...(image.studio?.originalForced === true ? { originalForced: true as const } : {}),
  };
}

/** The studio file of one size and format, or undefined when the photo has no such file. */
export function studioFileOf(
  image: ProductImage,
  size: StudioSize,
  format: RenditionFormat,
): StudioFile | undefined {
  return image.studio?.files.find((file) => file.size === size && file.format === format);
}

/** The pixel size the shop gets for this photo when the studio version is shown, else null. */
export function servedStudio(image: ProductImage): readonly StudioFile[] | null {
  const files = image.studio?.files ?? [];
  return image.studio?.choice === 'studio' && files.length > 0 ? files : null;
}

/** A panel read's size: `thumb`, `card`, `medium` or `large`, with `version=studio` meaning the studio files. */
export function parseVersion(value: unknown): 'original' | 'studio' | null {
  if (value === undefined || value === 'original') return 'original';
  return value === 'studio' ? 'studio' : null;
}

export { isStudioSize };
