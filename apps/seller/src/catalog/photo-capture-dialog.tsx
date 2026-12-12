'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { openCamera, sampleFrame, stopCamera, takeFrame } from './camera.ts';
import { captureHintsOf, type CaptureHint } from './photo-capture.ts';

/** How often the live checks look at the picture, and how many frames they remember. */
const SAMPLE_MS = 250;
const KEPT_FRAMES = 4;

/**
 * Take a photo with the device camera (photo studio 4c): a live picture with a square guide frame
 * that matches how the shop shows the photo, and a warning when the light is low or the camera
 * shakes. "Take photo" hands the picture to the same adjust-and-send steps as a picked file.
 */
export function PhotoCaptureDialog({
  onTaken,
  onCancel,
}: {
  readonly onTaken: (file: File) => void;
  readonly onCancel: () => void;
}) {
  const t = useTranslations('catalog.edit.photos.capture');
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'opening' | 'live' | 'denied' | 'unavailable'>('opening');
  const [hints, setHints] = useState<readonly CaptureHint[]>([]);
  const [taking, setTaking] = useState(false);

  useEffect(() => {
    let live = true;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    void openCamera().then(async (result) => {
      if (!live) {
        if (result.kind === 'ready') stopCamera(result.stream);
        return;
      }
      if (result.kind === 'failed') {
        setState(result.reason);
        return;
      }
      stream = result.stream;
      const element = video.current;
      if (element === null) return;
      element.srcObject = stream;
      try {
        await element.play();
      } catch {
        // A browser that refuses to play still shows the first frame; the checks wait for size.
      }
      if (!live) return;
      setState('live');
      const frames: Uint8Array[] = [];
      timer = setInterval(() => {
        const frame = sampleFrame(element);
        if (frame === null) return;
        frames.push(frame);
        if (frames.length > KEPT_FRAMES) frames.shift();
        setHints(captureHintsOf(frames));
      }, SAMPLE_MS);
    });
    return () => {
      live = false;
      if (timer !== undefined) clearInterval(timer);
      if (stream !== null) stopCamera(stream);
    };
  }, []);

  async function take() {
    const element = video.current;
    if (element === null) return;
    setTaking(true);
    const file = await takeFrame(element);
    setTaking(false);
    if (file !== null) onTaken(file);
  }

  const failed = state === 'denied' || state === 'unavailable';
  return (
    <Dialog
      open
      title={t('title')}
      onClose={onCancel}
      actions={
        <>
          <Button variant="link" onClick={onCancel}>
            {t('cancel')}
          </Button>
          {failed ? null : (
            <Button disabled={state !== 'live' || taking} onClick={() => void take()}>
              {t('take')}
            </Button>
          )}
        </>
      }
    >
      {failed ? (
        <Banner tone="attention">{t(state === 'denied' ? 'denied' : 'unavailable')}</Banner>
      ) : (
        <>
          <p className="text-sm">{t('help')}</p>
          <div className="relative mt-3 overflow-hidden rounded-md bg-muted">
            <video
              ref={video}
              muted
              playsInline
              aria-label={t('live')}
              className="block max-h-[60dvh] w-full bg-muted object-cover"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 flex items-center justify-center"
            >
              <div className="aspect-square h-[85%] rounded-md border-2 border-dashed border-on-accent shadow-[0_0_0_9999px] shadow-fg/40" />
            </div>
            {state === 'opening' ? (
              <p
                role="status"
                className="absolute inset-0 flex items-center justify-center text-sm text-fg-muted"
              >
                {t('opening')}
              </p>
            ) : null}
          </div>
          <div role="status" className="mt-2 flex flex-col gap-1 empty:hidden">
            {hints.map((hint) => (
              <Banner key={hint} tone="attention">
                {t(`hint.${hint}`)}
              </Banner>
            ))}
          </div>
        </>
      )}
    </Dialog>
  );
}
