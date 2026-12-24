'use client';

import { Button, FileButton, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { PICTURE_TYPES, uploadLibraryPicture } from '../library-picture.ts';
import type { MenuTools } from './menu-tools.ts';
import type { MenuImage } from './menu-types.ts';

/** A picture of the slide image library and its alternative text (required with a picture). */
export function PictureField({
  label,
  help,
  image,
  error,
  altError,
  tools,
  onChange,
}: {
  readonly label: string;
  readonly help: string;
  readonly image: MenuImage | null;
  readonly error?: string | undefined;
  readonly altError?: string | undefined;
  readonly tools: MenuTools;
  /** `change` gives the next picture from the newest one: an upload ends after other edits. */
  readonly onChange: (change: (now: MenuImage | null) => MenuImage | null) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const words = useTranslations('content.pages.editor.upload');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const { upload } = tools;
  const removal = useConfirmRemove();

  async function send(file: File) {
    if (upload === null) return;
    setBusy(true);
    setFailure(null);
    const sent = await uploadLibraryPicture(file, null, upload.csrfToken);
    setBusy(false);
    if (sent.kind === 'signed-out') window.location.assign('/session-ended');
    else if (sent.kind === 'refused') {
      setFailure(
        sent.width === null
          ? words(`error.${sent.reason as 'other'}`)
          : words('error.too-small-width', { width: sent.width, min: 960 }),
      );
    } else {
      upload.remember(sent.imageId, sent.preview);
      onChange((now) => ({ ref: sent.imageId, alt: now?.alt ?? '' }));
    }
  }

  const problem = failure ?? error;
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      {removal.dialog}
      <legend className="mb-1 p-0 text-sm font-medium text-fg">{label}</legend>
      <div className="flex flex-wrap items-center gap-3">
        {image === null ? null : (
          <img
            src={tools.pictureUrl(image.ref)}
            alt=""
            className="h-20 w-32 shrink-0 rounded-md bg-muted object-cover"
          />
        )}
        {upload === null ? null : (
          <FileButton
            accept={PICTURE_TYPES}
            disabled={busy}
            onFiles={(files) => {
              const file = files?.[0];
              if (file !== undefined) void send(file);
            }}
          >
            {image === null ? t('picture.upload') : t('picture.replace')}
          </FileButton>
        )}
        {image === null ? null : (
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              removal.ask({
                what: { thing: 'picture' },
                effect: 'save',
                onConfirm: () => onChange(() => null),
              })
            }
          >
            {t('picture.remove')}
          </Button>
        )}
        {busy ? (
          <span role="status" className="text-sm text-fg-muted">
            {words('busy')}
          </span>
        ) : null}
      </div>
      <p className="m-0 text-sm text-fg-muted">{upload === null ? t('picture.no-upload') : help}</p>
      {problem === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {problem}
        </p>
      )}
      {image === null ? null : (
        <TextField
          label={t('picture.alt')}
          value={image.alt}
          autoComplete="off"
          help={t('picture.alt-help')}
          error={altError}
          onChange={(event) => {
            const alt = event.target.value;
            onChange((now) => (now === null ? null : { ...now, alt }));
          }}
        />
      )}
    </fieldset>
  );
}
