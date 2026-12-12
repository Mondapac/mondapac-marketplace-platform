// A small preview of a picked photo for the edit dialog (photo studio 4a). The browser decodes it
// once, at screen size; turning only redraws it. Nothing is sent anywhere.

import { looksLikeHeic } from './photo-heic.ts';
import { PHOTO_MAX_INPUT_BYTES } from './photo-limits.ts';
import { keptRect, turnedSize, type PhotoEdit, type Turns } from './photo-edit.ts';
import { measureGrey, type HintMetrics } from './photo-hints.ts';

/** The longest side of the preview, in pixels. */
const PREVIEW_SIDE = 900;
/** The grey copy the hints are measured on, as on the server. */
const WORK_SIDE = 512;

export interface PhotoPreview {
  /** The photo's own size, in pixels (after the camera's orientation is applied). */
  readonly width: number;
  readonly height: number;
  /** Draws the photo turned onto the canvas, which is sized to fit. */
  readonly draw: (canvas: HTMLCanvasElement, turns: Turns) => void;
  /** What the hints are judged on, for the picture as it would be sent with these edits. */
  readonly measure: (edit: PhotoEdit) => HintMetrics | null;
  readonly close: () => void;
}

export type PreviewResult =
  | { readonly kind: 'ready'; readonly preview: PhotoPreview }
  | { readonly kind: 'refused'; readonly reason: 'too-large' | 'unreadable' | 'heic' };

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
        measure(edit) {
          const kept = keptRect(bitmap.width, bitmap.height, edit);
          const scale = Math.min(1, WORK_SIDE / Math.max(kept.width, kept.height));
          const width = Math.max(1, Math.round(kept.width * scale));
          const height = Math.max(1, Math.round(kept.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (context === null) return null;
          context.fillStyle = 'white';
          context.fillRect(0, 0, width, height);
          const whole = turnedSize(bitmap.width, bitmap.height, edit.turns);
          context.scale(scale, scale);
          context.translate(-kept.x, -kept.y);
          if (edit.turns === 1) context.transform(0, 1, -1, 0, whole.width, 0);
          else if (edit.turns === 2) context.transform(-1, 0, 0, -1, whole.width, whole.height);
          else if (edit.turns === 3) context.transform(0, -1, 1, 0, 0, whole.height);
          context.drawImage(bitmap, 0, 0);
          const rgba = context.getImageData(0, 0, width, height).data;
          const grey = new Uint8Array(width * height);
          for (let i = 0; i < grey.length; i += 1) {
            grey[i] = Math.round(
              0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!,
            );
          }
          return measureGrey(grey, width, height, Math.max(kept.width, kept.height));
        },
        close: () => bitmap.close(),
      },
    };
  } catch {
    return { kind: 'refused', reason: (await looksLikeHeic(file)) ? 'heic' : 'unreadable' };
  }
}
