'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { usePageWindow } from '../shell/store-context.tsx';
import type { ReviewPhoto } from './reviews-model.ts';
import type { ReviewPhotoUrl } from './review-photos.ts';
import { shrinkPhoto } from './shrink-photo.ts';

// The photo parts of the reviews (reviews v2 phase 6): a row of thumbnails, the large photo
// viewer and the form's photo picker. Every picture is a JPEG the API wrote; its URL is built by
// the page from an id, never taken from an answer.

/** A row of thumbnails; each opens the viewer at that photo. */
export function PhotoThumbs({
  photos,
  url,
  onOpen,
  className = 'rv-photos',
}: {
  readonly photos: readonly ReviewPhoto[];
  readonly url: ReviewPhotoUrl;
  readonly onOpen: (index: number) => void;
  readonly className?: string;
}) {
  const t = useTranslations('reviews.photos');
  const shown = photos.flatMap((photo) => {
    const src = url(photo.id, 'thumb');
    return src === undefined ? [] : [{ photo, src }];
  });
  if (shown.length === 0) return null;
  return (
    <ul className={className} aria-label={t('list', { count: shown.length })}>
      {shown.map(({ photo, src }, index) => (
        <li key={photo.id}>
          <button
            type="button"
            className="rv-thumb"
            aria-label={t('open', { n: index + 1, count: shown.length })}
            onClick={() => onOpen(index)}
          >
            <img src={src} alt="" width={96} height={96} loading="lazy" decoding="async" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The large photo in a modal dialog, with Previous and Next when there are several. Escape, the
 * Close button and a click outside the photo close it; the focus goes back where it was.
 */
export function PhotoViewer({
  photos,
  url,
  start,
  onClose,
}: {
  readonly photos: readonly ReviewPhoto[];
  readonly url: ReviewPhotoUrl;
  /** The photo to show first; null: the viewer is closed. */
  readonly start: number | null;
  readonly onClose: () => void;
}) {
  const t = useTranslations('reviews.photos');
  const dialog = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start ?? 0);
  const titleId = useId();
  useEffect(() => {
    const node = dialog.current;
    if (node === null) return;
    if (start === null) {
      if (node.open) node.close();
      return;
    }
    setIndex(start);
    if (!node.open) node.showModal();
  }, [start]);
  usePageWindow(start !== null);
  const count = photos.length;
  const photo = photos[Math.min(index, count - 1)];
  const src = photo === undefined ? undefined : url(photo.id, 'large');
  return (
    <dialog
      ref={dialog}
      className="rv-viewer"
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        // A click on the backdrop (the dialog itself, not its content) closes it.
        if (event.target === dialog.current) dialog.current.close();
      }}
    >
      <div className="rv-viewer-box">
        <p id={titleId} className="rv-viewer-title">
          {t('viewer-title', { n: Math.min(index, count - 1) + 1, count })}
        </p>
        {src === undefined || photo === undefined ? null : (
          <img
            src={src}
            alt={t('viewer-alt', { n: Math.min(index, count - 1) + 1, count })}
            width={photo.width}
            height={photo.height}
          />
        )}
        <div className="rv-viewer-acts">
          {count > 1 ? (
            <>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setIndex((index - 1 + count) % count)}
              >
                {t('previous')}
              </button>
              <button
                type="button"
                className="btn ghost"
                onClick={() => setIndex((index + 1) % count)}
              >
                {t('next')}
              </button>
            </>
          ) : null}
          <button type="button" className="btn" onClick={() => dialog.current?.close()}>
            {t('close')}
          </button>
        </div>
      </div>
    </dialog>
  );
}

/** A photo the buyer picked in this form, shrunk and ready to send. */
export interface PickedPhoto {
  readonly key: string;
  readonly data: string;
  readonly preview: string;
}

/**
 * The form's photos: the review's own photos (each can be marked to take off) and new ones the
 * buyer picks, up to the Market's number. Nothing is sent until the form is saved.
 */
export function PhotoPicker({
  max,
  existing,
  url,
  removed,
  picked,
  onRemoved,
  onPicked,
}: {
  readonly max: number;
  readonly existing: readonly ReviewPhoto[];
  readonly url: ReviewPhotoUrl;
  /** The ids of the review's photos marked to take off. */
  readonly removed: readonly string[];
  readonly picked: readonly PickedPhoto[];
  readonly onRemoved: (ids: readonly string[]) => void;
  readonly onPicked: (photos: readonly PickedPhoto[]) => void;
}) {
  const t = useTranslations('reviews.photos');
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const kept = existing.filter((photo) => !removed.includes(photo.id));
  const room = Math.max(0, max - kept.length - picked.length);

  async function pick(files: FileList | null): Promise<void> {
    if (files === null || files.length === 0) return;
    setBusy(true);
    setProblem(null);
    const added: PickedPhoto[] = [];
    let refused: string | null = null;
    for (const file of Array.from(files)) {
      if (added.length >= room) {
        refused = 'too-many';
        break;
      }
      const shrunk = await shrinkPhoto(file);
      if (shrunk.kind === 'ok') {
        added.push({
          key: `${Date.now()}-${added.length}`,
          data: shrunk.data,
          preview: shrunk.preview,
        });
      } else refused = shrunk.reason;
    }
    setBusy(false);
    if (input.current !== null) input.current.value = '';
    if (added.length > 0) onPicked([...picked, ...added]);
    if (refused !== null) setProblem(refused);
  }

  return (
    <fieldset className="rv-photo-pick" aria-describedby={`${id}-hint`}>
      <legend>{t('legend')}</legend>
      <small id={`${id}-hint`}>{t('hint', { max })}</small>
      <ul className="rv-photos">
        {existing.map((photo, index) => {
          const src = url(photo.id, 'thumb');
          const off = removed.includes(photo.id);
          return (
            <li key={photo.id} className={off ? 'rv-photo-off' : undefined}>
              {src === undefined ? null : (
                <img src={src} alt={t('yours', { n: index + 1 })} width={96} height={96} />
              )}
              <button
                type="button"
                className="rv-photo-x"
                aria-pressed={off}
                onClick={() =>
                  onRemoved(off ? removed.filter((r) => r !== photo.id) : [...removed, photo.id])
                }
              >
                {off ? t('keep') : t('remove')}
              </button>
            </li>
          );
        })}
        {picked.map((photo, index) => (
          <li key={photo.key}>
            <img src={photo.preview} alt={t('new', { n: index + 1 })} width={96} height={96} />
            <button
              type="button"
              className="rv-photo-x"
              onClick={() => onPicked(picked.filter((p) => p.key !== photo.key))}
            >
              {t('remove')}
            </button>
          </li>
        ))}
      </ul>
      {room === 0 ? (
        <small>{t('full', { max })}</small>
      ) : (
        <label className="btn ghost rv-photo-add" aria-disabled={busy || undefined}>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            multiple={room > 1}
            disabled={busy}
            onChange={(event) => void pick(event.target.files)}
          />
          <span>{busy ? t('preparing') : t('add')}</span>
        </label>
      )}
      <small>{t('check-note')}</small>
      {problem === null ? null : (
        <small className="err" role="alert">
          {t(`refused.${problem}`, { max })}
        </small>
      )}
    </fieldset>
  );
}
