'use client';

import { Button, SwitchRow, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { PictureLibraryDialog } from '../picture-library-dialog.tsx';
import { isReadyPicture } from '../sliders/ready-pictures.ts';
import { UploadButton, useUpload } from '../sliders/slide-picture.tsx';
import { pictureUrlOf } from '../sliders/slider-tools.ts';
import { CountedHelp, type PopupSectionProps } from './popup-fields.tsx';
import { ALT_MAX, type PopupPictureAccess } from './popup-types.ts';

export interface PopupPictureTools extends PopupPictureAccess {
  readonly csrfToken: string;
  readonly zone: string;
  /** An upload began (1) or ended (-1): nothing is saved meanwhile. */
  readonly uploading: (by: 1 | -1) => void;
}

/**
 * The picture of a popup window (popup upgrade PR 3.3): one of the slide library, a new upload or
 * a ready-made one; its description, unless it is decoration; and, if wanted, another picture for
 * phones, which the same description serves. Both are wide: a phone shows a thin strip of it.
 */
export function PopupPictureFields({
  form,
  baseline,
  errorOf,
  change,
  disabled,
  tools,
}: PopupSectionProps & { readonly disabled: boolean; readonly tools: PopupPictureTools }) {
  const t = useTranslations('content.popups.editor');
  // The pictures sent from this page, shown from here instead of read again.
  const [uploaded, setUploaded] = useState<ReadonlyMap<string, string>>(new Map());
  const upload = useUpload({
    csrfToken: tools.csrfToken,
    uploading: tools.uploading,
    remember: (ref, preview) => setUploaded((now) => new Map(now).set(ref, preview)),
  });
  const slot = {
    disabled: disabled || upload.busy,
    tools,
    pictureUrl: (ref: string) => pictureUrlOf(ref, uploaded, tools.marketId),
    onFile: (file: File, put: (ref: string) => void) => upload.pick(file, 'wide', put),
  };
  return (
    <>
      <PictureSlot
        {...slot}
        name="image"
        value={form.imageRef}
        error={errorOf('imageRef')}
        onChange={(imageRef) =>
          // Without a main picture there is none for phones either.
          change(
            imageRef === '' ? { imageRef, phoneRef: '' } : { imageRef },
            'imageRef',
            'phoneRef',
            'alt',
          )
        }
      />
      {form.imageRef === '' ? null : (
        <>
          <SwitchRow
            label={t('decorative')}
            help={t('decorative-help')}
            checked={form.decorative}
            changed={form.decorative !== baseline.decorative}
            onCheckedChange={(checked) => change({ decorative: checked }, 'alt')}
          />
          {form.decorative ? null : (
            <TextField
              label={t('alt')}
              value={form.alt}
              autoComplete="off"
              error={errorOf('alt')}
              help={<CountedHelp text={t('alt-help')} value={form.alt} max={ALT_MAX} />}
              onChange={(event) => change({ alt: event.target.value }, 'alt')}
            />
          )}
          <PictureSlot
            {...slot}
            name="phone"
            value={form.phoneRef}
            error={errorOf('phoneRef')}
            onChange={(phoneRef) => change({ phoneRef }, 'phoneRef')}
          />
        </>
      )}
      {upload.busy ? (
        <p role="status" className="m-0 text-sm text-fg-muted">
          {upload.busyText}
        </p>
      ) : null}
      {upload.failure === null ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {upload.failure}
        </p>
      )}
      {upload.dialog}
    </>
  );
}

function PictureSlot({
  name,
  value,
  error,
  disabled,
  tools,
  pictureUrl,
  onFile,
  onChange,
}: {
  readonly name: 'image' | 'phone';
  readonly value: string;
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly tools: PopupPictureTools;
  readonly pictureUrl: (ref: string) => string;
  readonly onFile: (file: File, put: (ref: string) => void) => void;
  readonly onChange: (ref: string) => void;
}) {
  const t = useTranslations('content.popups.editor.picture');
  const id = useId();
  const [choosing, setChoosing] = useState(false);
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      disabled={disabled}
      tabIndex={-1}
      aria-invalid={error === undefined ? undefined : true}
      aria-describedby={error === undefined ? `${id}-help` : `${id}-help ${id}-error`}
    >
      <legend className="mb-1 p-0 text-sm font-medium text-fg">
        {t(`${name}.title`)} <span className="font-normal text-fg-muted">{t('optional')}</span>
      </legend>
      <div className="flex flex-wrap items-center gap-3">
        {value === '' ? null : (
          <img
            src={pictureUrl(value)}
            alt=""
            className={`h-20 w-32 shrink-0 rounded-md bg-muted ${
              isReadyPicture(value) ? 'object-contain' : 'object-cover'
            }`}
          />
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          onClick={() => setChoosing(true)}
        >
          {t(`${name}.choose`)}
        </Button>
        {tools.upload ? (
          <UploadButton
            label={t(`${name}.upload`)}
            disabled={disabled}
            onFile={(file) => onFile(file, onChange)}
          />
        ) : null}
        {value === '' ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() => onChange('')}
          >
            {t(`${name}.remove`)}
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="m-0 text-sm text-fg-muted">
        {t(`${name}.help`)} {tools.upload ? t('file-help') : t('no-upload')}
      </p>
      {error === undefined ? null : (
        <p id={`${id}-error`} role="alert" className="m-0 text-sm text-critical-fg">
          {error}
        </p>
      )}
      {choosing ? (
        <PictureLibraryDialog
          title={t(`${name}.choose-title`)}
          value={value}
          browse={tools.browse}
          zone={tools.zone}
          pictureUrl={pictureUrl}
          onClose={() => setChoosing(false)}
          onChoose={(ref) => {
            onChange(ref);
            setChoosing(false);
          }}
        />
      ) : null}
    </fieldset>
  );
}
