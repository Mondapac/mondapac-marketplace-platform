// The phone or laptop camera for the seller's photo capture mode (photo studio 4c). Browser only:
// the picture goes nowhere until the seller keeps it, and then it is sent like any picked photo.

import { SAMPLE_SIDE } from './photo-capture.ts';

export type CameraResult =
  | { readonly kind: 'ready'; readonly stream: MediaStream }
  | { readonly kind: 'failed'; readonly reason: 'denied' | 'unavailable' };

/** Whether this browser can open a camera at all (it needs a secure page). */
export const cameraSupported = (): boolean =>
  typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function';

/** Opens the back camera when there is one (the front one on a laptop). */
export async function openCamera(): Promise<CameraResult> {
  if (!cameraSupported()) return { kind: 'failed', reason: 'unavailable' };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 2560 },
        height: { ideal: 1920 },
      },
    });
    return { kind: 'ready', stream };
  } catch (error) {
    const name = error instanceof DOMException ? error.name : '';
    return {
      kind: 'failed',
      reason: name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable',
    };
  }
}

export const stopCamera = (stream: MediaStream): void => {
  for (const track of stream.getTracks()) track.stop();
};

/** A small grey copy of the live picture for the light and shake checks; null before it plays. */
export function sampleFrame(video: HTMLVideoElement): Uint8Array | null {
  if (video.videoWidth === 0 || video.videoHeight === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = SAMPLE_SIDE;
  canvas.height = SAMPLE_SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) return null;
  context.drawImage(video, 0, 0, SAMPLE_SIDE, SAMPLE_SIDE);
  const rgba = context.getImageData(0, 0, SAMPLE_SIDE, SAMPLE_SIDE).data;
  const grey = new Uint8Array(SAMPLE_SIDE * SAMPLE_SIDE);
  for (let i = 0; i < grey.length; i += 1) {
    grey[i] = Math.round(
      0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!,
    );
  }
  return grey;
}

/** The current picture as a JPEG file, at the camera's own size. */
export async function takeFrame(video: HTMLVideoElement): Promise<File | null> {
  if (video.videoWidth === 0 || video.videoHeight === 0) return null;
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (context === null) return null;
  context.drawImage(video, 0, 0);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.92),
  );
  return blob === null
    ? null
    : new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' });
}
