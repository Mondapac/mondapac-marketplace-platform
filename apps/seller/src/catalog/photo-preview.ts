// A small preview of a picked photo for the edit dialog (photo studio 4a). The browser decodes it
// once, at screen size; turning only redraws it. Nothing is sent anywhere.

import { PHOTO_MAX_INPUT_BYTES } from './photo-limits.ts';
import { turnedSize, type Turns } from './photo-edit.ts';

/** The longest side of the preview, in pixels. */
const PREVIEW_SIDE = 900;

export interface PhotoPreview {
  /** The photo's own size, in pixels (after the camera's orientation is applied). */
  readonly width: number;
  readonly height: number;
  /** Draws the photo turned onto the canvas, which is sized to fit. */
  readonly draw: (canvas: HTMLCanvasElement, turns: Turns) => void;
  readonly close: () => void;
}

export type PreviewResult =
  | { readonly kind: 'ready'; readonly preview: PhotoPreview }
  | { readonly kind: 'refused'; readonly reason: 'too-large' | 'unreadable' };

export async function loadPreview(file: File): Promise<PreviewResult> {
  if (file.size > PHOTO_MAX_INPUT_BYTES) return { kind: 'refused', reason: 'too-large' };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, PREVIEW_SIDE / Math.max(bitmap.width, bitmap.height));
    return {
      kind: 'ready',
      preview: {
        width: bitmap.width,
        height: bitmap.height,
        draw(canvas, turns) {
          const w = Math.max(1, Math.round(bitmap.width * scale));
          const h = Math.max(1, Math.round(bitmap.height * scale));
          const box = turnedSize(w, h, turns);
          canvas.width = box.width;
          canvas.height = box.height;
          const context = canvas.getContext('2d');
          if (context === null) return;
          context.fillStyle = 'white';
          context.fillRect(0, 0, box.width, box.height);
          if (turns === 1) context.transform(0, 1, -1, 0, box.width, 0);
          else if (turns === 2) context.transform(-1, 0, 0, -1, box.width, box.height);
          else if (turns === 3) context.transform(0, -1, 1, 0, 0, box.height);
          context.drawImage(bitmap, 0, 0, w, h);
        },
        close: () => bitmap.close(),
      },
    };
  } catch {
    return { kind: 'refused', reason: 'unreadable' };
  }
}
