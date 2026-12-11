'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  isUnedited,
  keptRect,
  NO_EDIT,
  squareTrim,
  turned,
  turnedSize,
  withTrim,
  type PhotoEdit,
  type Trim,
} from './photo-edit.ts';
import { hintsOf, type Hint } from './photo-hints.ts';
import { loadPreview, type PhotoPreview } from './photo-preview.ts';

const SIDES: readonly (keyof Trim)[] = ['left', 'right', 'top', 'bottom'];

/**
 * Turn and trim one picked photo before it is sent (photo studio 4a). The seller sees the photo,
 * turns it by quarter turns, trims each edge with a slider (or takes the largest square at once)
 * and sends it, or sends it as it is, or leaves it out. `position` and `total` say where the photo
 * is in the batch just picked.
 */
export function PhotoEditDialog({
  file,
  position,
  total,
  onSend,
  onSkip,
  onCancel,
  onUnreadable,
}: {
  readonly file: File;
  readonly position: number;
  readonly total: number;
  readonly onSend: (edit: PhotoEdit) => void;
  readonly onSkip: () => void;
  /** Escape or the backdrop: stops the rest of the batch too. */
  readonly onCancel: () => void;
  readonly onUnreadable: (reason: 'too-large' | 'unreadable' | 'heic') => void;
}) {
  const t = useTranslations('catalog.edit.photos.edit');
  const [edit, setEdit] = useState<PhotoEdit>(NO_EDIT);
  const [preview, setPreview] = useState<PhotoPreview | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const sendButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let live = true;
    let loaded: PhotoPreview | null = null;
    setEdit(NO_EDIT);
    setPreview(null);
    void loadPreview(file).then((result) => {
      if (!live) {
        if (result.kind === 'ready') result.preview.close();
        return;
      }
      if (result.kind === 'refused') {
        onUnreadable(result.reason);
        return;
      }
      loaded = result.preview;
      setPreview(result.preview);
    });
    return () => {
      live = false;
      loaded?.close();
    };
    // The batch moves on by giving this dialog the next file.
  }, [file]);

  // Enter should send the photo, not leave it out: focus moves to Send once the photo is open.
  useEffect(() => {
    if (preview !== null) sendButton.current?.focus();
  }, [preview]);

  useEffect(() => {
    if (preview !== null && canvas.current !== null) preview.draw(canvas.current, edit.turns);
  }, [preview, edit.turns]);

  const whole = preview === null ? null : turnedSize(preview.width, preview.height, edit.turns);
  const kept = preview === null ? null : keptRect(preview.width, preview.height, edit);
  const unedited = isUnedited(edit);
  const [hints, setHints] = useState<readonly Hint[]>([]);
  // The hints follow the picture as edited; the measuring waits a moment while a slider moves.
  useEffect(() => {
    if (preview === null) return undefined;
    const timer = setTimeout(() => {
      const metrics = preview.measure(edit);
      setHints(metrics === null ? [] : hintsOf(metrics));
    }, 120);
    return () => clearTimeout(timer);
  }, [preview, edit]);

  return (
    <Dialog
      open
      title={t('title', { position, total })}
      onClose={onCancel}
      actions={
        <>
          <Button variant="link" onClick={onSkip}>
            {t('skip')}
          </Button>
          <Button ref={sendButton} disabled={preview === null} onClick={() => onSend(edit)}>
            {unedited ? t('send-as-is') : t('send')}
          </Button>
        </>
      }
    >
      <p className="text-sm">{t('help')}</p>
      <div
        className="relative mx-auto mt-3 flex max-h-72 w-full justify-center overflow-hidden rounded-md bg-muted"
        data-testid="photo-edit-preview"
      >
        {preview === null || whole === null ? (
          <p role="status" className="p-6 text-sm text-fg-muted">
            {t('loading')}
          </p>
        ) : (
          <div className="relative inline-block max-w-full">
            <canvas
              ref={canvas}
              role="img"
              aria-label={t('preview-alt')}
              className="block max-h-72 max-w-full"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute border-2 border-on-accent shadow-[0_0_0_9999px] shadow-fg/45"
              style={{
                left: `${edit.trim.left * 100}%`,
                right: `${edit.trim.right * 100}%`,
                top: `${edit.trim.top * 100}%`,
                bottom: `${edit.trim.bottom * 100}%`,
              }}
            />
          </div>
        )}
      </div>
      {preview === null || kept === null ? null : (
        <p className="mt-2 text-sm text-fg-muted" role="status">
          {t('size', { width: kept.width, height: kept.height })}
        </p>
      )}
      {hints.length === 0 ? null : (
        <ul className="mt-2 flex flex-col gap-1" aria-label={t('hints')}>
          {hints.map((hint) => (
            <li key={hint}>
              <Banner tone={hint === 'too-small' ? 'critical' : 'attention'}>
                {t(`hint.${hint}`)}
              </Banner>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"

          disabled={preview === null}
          onClick={() => setEdit((c) => turned(c, -1))}
        >
          {t('turn-left')}
        </Button>
        <Button
          variant="secondary"

          disabled={preview === null}
          onClick={() => setEdit((c) => turned(c, 1))}
        >
          {t('turn-right')}
        </Button>
        <Button
          variant="secondary"

          disabled={preview === null || whole === null}
          onClick={() =>
            whole !== null &&
            setEdit((c) => ({ ...c, trim: squareTrim(whole.width, whole.height) }))
          }
        >
          {t('square')}
        </Button>
        <Button variant="quiet" disabled={unedited} onClick={() => setEdit(NO_EDIT)}>
          {t('reset')}
        </Button>
      </div>
      <fieldset className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2" disabled={preview === null}>
        <legend className="text-sm font-medium text-fg">{t('trim')}</legend>
        {SIDES.map((side) => (
          <label key={side} className="flex flex-col gap-1 text-sm">
            <span>
              {t(`trim-${side}`)}: {Math.round(edit.trim[side] * 100)}%
            </span>
            <input
              type="range"
              min={0}
              max={90}
              step={1}
              value={Math.round(edit.trim[side] * 100)}
              onChange={(event) =>
                setEdit((c) => withTrim(c, side, Number(event.target.value) / 100))
              }
            />
          </label>
        ))}
      </fieldset>
    </Dialog>
  );
}
