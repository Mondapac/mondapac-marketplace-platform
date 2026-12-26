'use client';

import { Button, SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState, type ReactNode } from 'react';
import { useConfirmRemove, type RemovedThing } from '../../shared/confirm-remove.tsx';
import { partsText } from '../../shared/intl.ts';
import { PictureLibraryDialog, type LibraryShape } from '../picture-library-dialog.tsx';
import { isReadyPicture } from '../sliders/ready-pictures.ts';
import { UploadButton, useUpload } from '../sliders/slide-picture.tsx';
import type { CropShape } from '../sliders/slide-crop.ts';
import { pictureUrlOf } from '../sliders/slider-tools.ts';
import { CountedHelp, type PopupSectionProps } from './popup-fields.tsx';
import { ALT_MAX, DESCRIPTION_MAX, type PopupPictureAccess } from './popup-types.ts';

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
  const { slot, status } = usePictures(tools, disabled);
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
      {status}
    </>
  );
}

/**
 * A picture-only popup (popup upgrade PR 3.7): the designed picture that is the whole popup, the
 * words on it, and, if wanted, a tall one for phones. Only uploads: a ready-made picture says
 * nothing by itself.
 */
export function PopupDesignFields({
  form,
  errorOf,
  change,
  disabled,
  tools,
}: Omit<PopupSectionProps, 'baseline'> & {
  readonly disabled: boolean;
  readonly tools: PopupPictureTools;
}) {
  const t = useTranslations('content.popups.editor');
  const { slot, status } = usePictures(tools, disabled);
  return (
    <>
      <PictureSlot
        {...slot}
        name="design"
        value={form.pictureRef}
        error={errorOf('pictureRef')}
        onChange={(pictureRef) => change({ pictureRef }, 'pictureRef')}
      />
      <TextAreaField
        label={t('description')}
        rows={3}
        value={form.description}
        error={errorOf('description')}
        help={
          <CountedHelp
            text={t('description-help')}
            value={form.description}
            max={DESCRIPTION_MAX}
            warnNumbers="offer"
          />
        }
        onChange={(event) => change({ description: event.target.value }, 'description')}
      />
      {/* Kept while a popup for desktops only still has one, so it can be removed. */}
      {form.devices === 'desktop' && form.picturePhoneRef === '' ? null : (
        <PictureSlot
          {...slot}
          name="design-phone"
          value={form.picturePhoneRef}
          error={errorOf('picturePhoneRef')}
          warning={
            form.pictureRef !== '' && form.picturePhoneRef === ''
              ? t('picture.design-phone.missing')
              : undefined
          }
          onChange={(picturePhoneRef) => change({ picturePhoneRef }, 'picturePhoneRef')}
        />
      )}
      {status}
    </>
  );
}

/** What each picture is: the shape it is cut to, and how it is found and shown again. */
const SLOTS = {
  image: { crop: 'wide', library: undefined, size: 'desktop-small', box: 'h-20 w-32' },
  phone: { crop: 'wide', library: undefined, size: 'desktop-small', box: 'h-20 w-32' },
  design: { crop: 'popup', library: 'popup', size: 'popup-small', box: 'h-36 w-44' },
  'design-phone': {
    crop: 'popup-phone',
    library: 'mobile',
    size: 'mobile-small',
    box: 'h-36 w-28',
  },
  // Of a sign-up form: a tall one beside it, and a wide one above it on a phone.
  art: { crop: 'side', library: 'mobile', size: 'mobile-small', box: 'h-36 w-28' },
  'art-phone': { crop: 'wide', library: 'wide', size: 'desktop-small', box: 'h-20 w-52' },
} as const satisfies Record<
  string,
  {
    readonly crop: CropShape;
    readonly library: LibraryShape | undefined;
    readonly size: Parameters<typeof pictureUrlOf>[3];
    readonly box: string;
  }
>;
type SlotName = keyof typeof SLOTS;

/** What the confirm dialog calls each picture. */
const REMOVED = {
  image: 'picture',
  phone: 'phone-picture',
  design: 'designed-picture',
  'design-phone': 'phone-picture',
  art: 'picture',
  'art-phone': 'phone-picture',
} as const satisfies Record<SlotName, RemovedThing>;

/** One upload at a time for the pictures of a popup, and how it stands. */
export function usePictures(tools: PopupPictureTools, disabled: boolean) {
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
    pictureUrl: (ref: string, name: SlotName) =>
      pictureUrlOf(ref, uploaded, tools.marketId, SLOTS[name].size),
    onFile: (file: File, name: SlotName, put: (ref: string) => void) =>
      upload.pick(file, SLOTS[name].crop, put),
  };
  const status = (
    <>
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
  return { slot, status };
}

export function PictureSlot({
  name,
  language,
  value,
  error,
  warning,
  disabled,
  tools,
  pictureUrl,
  onFile,
  onChange,
}: {
  readonly name: SlotName;
  /** The name of the language it is for, where the form has the same picture for several. */
  readonly language?: string | undefined;
  readonly value: string;
  readonly error: string | undefined;
  /** What buyers would miss as it stands; it never stops a save. */
  readonly warning?: string | undefined;
  readonly disabled: boolean;
  readonly tools: PopupPictureTools;
  readonly pictureUrl: (ref: string, name: SlotName) => string;
  readonly onFile: (file: File, name: SlotName, put: (ref: string) => void) => void;
  readonly onChange: (ref: string) => void;
}) {
  const t = useTranslations('content.popups.editor.picture');
  const locale = useLocale();
  const id = useId();
  const { library, box } = SLOTS[name];
  const [choosing, setChoosing] = useState(false);
  const removal = useConfirmRemove();
  // Seen once above the group, and heard with each control.
  const named = (text: string): ReactNode =>
    language === undefined ? (
      text
    ) : (
      <>
        {text}
        <span className="sr-only">, {language}</span>
      </>
    );
  return (
    <fieldset
      className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0"
      disabled={disabled}
      tabIndex={-1}
      aria-invalid={error === undefined ? undefined : true}
      aria-describedby={error === undefined ? `${id}-help` : `${id}-help ${id}-error`}
    >
      {removal.dialog}
      <legend className="mb-1 p-0 text-sm font-medium text-fg">
        {named(t(`${name}.title`))}
        {name === 'design' || name === 'art' ? null : (
          <span className="font-normal text-fg-muted"> {t('optional')}</span>
        )}
      </legend>
      <div className="flex flex-wrap items-center gap-3">
        {value === '' ? null : (
          <img
            src={pictureUrl(value, name)}
            alt=""
            className={`${box} shrink-0 rounded-md bg-muted ${
              library !== undefined || isReadyPicture(value) ? 'object-contain' : 'object-cover'
            }`}
          />
        )}
        <Button
          type="button"
          variant="secondary"
          disabled={disabled}
          onClick={() => setChoosing(true)}
        >
          {named(t(`${name}.choose`))}
        </Button>
        {tools.upload ? (
          <UploadButton
            label={named(t(`${name}.upload`))}
            disabled={disabled}
            onFile={(file) => onFile(file, name, onChange)}
          />
        ) : null}
        {value === '' ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() =>
              removal.ask({
                what:
                  language === undefined
                    ? { thing: REMOVED[name] }
                    : {
                        name: t(name === 'art-phone' ? 'phone-of-language' : 'of-language', {
                          language,
                        }),
                      },
                effect: 'publish',
                onConfirm: () => onChange(''),
              })
            }
          >
            {named(t(`${name}.remove`))}
          </Button>
        )}
      </div>
      <p id={`${id}-help`} className="m-0 text-sm text-fg-muted">
        {t(`${name}.help`)}{' '}
        {library === undefined
          ? t(tools.upload ? 'file-help' : 'no-upload')
          : tools.upload
            ? null
            : t('no-upload')}
      </p>
      {warning === undefined ? null : <p className="m-0 text-sm text-attention-fg">{warning}</p>}
      {error === undefined ? null : (
        <p id={`${id}-error`} role="alert" className="m-0 text-sm text-critical-fg">
          {error}
        </p>
      )}
      {choosing ? (
        <PictureLibraryDialog
          title={
            language === undefined
              ? t(`${name}.choose-title`)
              : partsText([t(`${name}.choose-title`), language], locale, ', ')
          }
          value={value}
          {...(library === undefined ? {} : { shape: library })}
          browse={tools.browse}
          zone={tools.zone}
          pictureUrl={(ref) => pictureUrl(ref, name)}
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
