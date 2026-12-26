'use client';

import { Button, Dialog, FileButton, IconChoiceGrid, Select, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, type ReactNode } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import type { ImageCrop } from '../../categories/image-prepare.ts';
import { callApi } from '../../api/client.ts';
import { languageLabel } from '../../shared/intl.ts';
import { TRANSLATION_LANGUAGES_PATH, type TranslationLanguage } from '../../translations/types.ts';
import { PICTURE_TYPES, uploadLibraryPicture, uploadPopupPicture } from '../library-picture.ts';
import { CropDialog } from './crop-dialog.tsx';
import { FocusField } from './focus-field.tsx';
import { READY_PICTURES, isReadyPicture, readyPictureUrl } from './ready-pictures.ts';
import { CROP_SHAPES, type CropShape } from './slide-crop.ts';
import type { SliderCode } from './slider-document.ts';
import { errorText, type SliderTools } from './slider-tools.ts';
import {
  CENTRE,
  type LanguagePicture,
  type PictureFile,
  type Slide,
  type SlidePicture,
} from './slider-types.ts';

/**
 * Sends one picture to the library, and says why when it is refused. The admin first chooses the
 * part to send in the shape the library keeps (slider PR 2.2): `pick` opens that dialog, `dialog`
 * is where it is drawn. A tall picture is a phone picture: sent as both sizes of one upload. The
 * pictures of a picture-only popup are sent by themselves.
 */
export function useUpload(tools: Pick<SliderTools, 'csrfToken' | 'remember' | 'uploading'>) {
  const words = useTranslations('content.pages.editor.upload');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [cropping, setCropping] = useState<{
    readonly file: File;
    readonly shape: CropShape;
    readonly onSent: (ref: string) => void;
  } | null>(null);
  async function send(
    file: File,
    shape: CropShape,
    crop: ImageCrop,
    onSent: (ref: string) => void,
  ) {
    setBusy(true);
    setFailure(null);
    tools.uploading(1);
    try {
      const sent = await (shape === 'popup' || shape === 'popup-phone' || shape === 'side'
        ? uploadPopupPicture(file, shape === 'popup' ? 'popup' : 'mobile', tools.csrfToken, crop)
        : uploadLibraryPicture(file, shape === 'tall' ? 'same' : null, tools.csrfToken, crop));
      if (sent.kind === 'signed-out') window.location.assign('/session-ended');
      else if (sent.kind === 'refused') {
        setFailure(
          sent.width === null
            ? words(`error.${sent.reason as 'other'}`)
            : words('error.too-small-width', {
                width: sent.width,
                min: CROP_SHAPES[shape].minWidth,
              }),
        );
      } else {
        tools.remember(sent.imageId, sent.preview);
        onSent(sent.imageId);
      }
    } finally {
      setBusy(false);
      tools.uploading(-1);
    }
  }
  const pick = (file: File, shape: CropShape, onSent: (ref: string) => void) => {
    setFailure(null);
    setCropping({ file, shape, onSent });
  };
  const dialog: ReactNode =
    cropping === null ? null : (
      <CropDialog
        file={cropping.file}
        shape={cropping.shape}
        onCancel={() => setCropping(null)}
        onUse={(crop) => {
          setCropping(null);
          void send(cropping.file, cropping.shape, crop, cropping.onSent);
        }}
      />
    );
  return { busy, failure, busyText: words('busy'), pick, dialog };
}

export function UploadButton({
  label,
  disabled,
  onFile,
}: {
  readonly label: ReactNode;
  readonly disabled: boolean;
  readonly onFile: (file: File) => void;
}) {
  return (
    <FileButton
      accept={PICTURE_TYPES}
      disabled={disabled}
      onFiles={(files) => {
        const file = files?.[0];
        if (file !== undefined) onFile(file);
      }}
    >
      {label}
    </FileButton>
  );
}

function Shown({ file, tools }: { readonly file: PictureFile; readonly tools: SliderTools }) {
  return (
    <img
      src={tools.pictureUrl(file.ref)}
      alt=""
      className={`h-20 w-32 shrink-0 rounded-md bg-muted ${
        isReadyPicture(file.ref) ? 'object-contain' : 'object-cover'
      }`}
    />
  );
}

/**
 * A slide's picture: uploaded, or one of the ready-made ones, with its description. A picture-only
 * slide has its words in the picture, so it can have one for each language of the site.
 */
export function SlidePictureFields({
  slide,
  tools,
  errorAt,
  onChange,
}: {
  readonly slide: Slide;
  readonly tools: SliderTools;
  /** The problem at a place of this slide (`picture.alt`). */
  readonly errorAt: (place: string) => SliderCode | undefined;
  /** `change` gives the next picture from the newest one: an upload ends after other edits. */
  readonly onChange: (change: (now: SlidePicture | null) => SlidePicture | null) => void;
}) {
  const t = useTranslations('content.sliders');
  const upload = useUpload(tools);
  const [choosing, setChoosing] = useState(false);
  const { picture } = slide;
  const only = slide.style === 'picture-only';
  // A new main picture starts with its point in the centre; its phone picture stays.
  const put = (ref: string) =>
    onChange(
      (now) =>
        ({
          alt: null,
          phone: null,
          languages: [],
          ...now,
          ref,
          focus: CENTRE,
        }) satisfies SlidePicture,
    );
  const removal = useConfirmRemove();
  const { disabled } = tools;
  const problem = upload.failure ?? errorText(t, errorAt('picture') ?? errorAt('picture.ref'));

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
      <legend className="mb-1 p-0 text-sm font-medium text-fg">{t('picture.title')}</legend>
      <div className="flex flex-wrap items-center gap-3">
        {picture === null ? null : <Shown file={picture} tools={tools} />}
        <UploadButton
          label={picture === null ? t('picture.upload') : t('picture.replace')}
          disabled={disabled || upload.busy}
          onFile={(file) => upload.pick(file, 'wide', put)}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || upload.busy}
          onClick={() => setChoosing(true)}
        >
          {t('picture.ready')}
        </Button>
        {picture === null ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled || upload.busy}
            onClick={() =>
              removal.ask({
                what: { thing: 'picture' },
                effect: 'publish',
                onConfirm: () => onChange(() => null),
              })
            }
          >
            {t('picture.remove')}
          </Button>
        )}
        {upload.busy ? (
          <span role="status" className="text-sm text-fg-muted">
            {upload.busyText}
          </span>
        ) : null}
      </div>
      <p className="m-0 text-sm text-fg-muted">{t('picture.help')}</p>
      {problem === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {problem}
        </p>
      )}
      {upload.dialog}
      {removal.dialog}
      {picture === null ? null : (
        <FocusField
          src={tools.pictureUrl(picture.ref)}
          focus={picture.focus}
          label={t('picture.focus')}
          disabled={disabled}
          onChange={(focus) => onChange((now) => (now === null ? null : { ...now, focus }))}
        />
      )}
      {picture === null ? null : (
        <PhonePictureField picture={picture} tools={tools} errorAt={errorAt} onChange={onChange} />
      )}
      {picture === null ? null : (
        <AltField
          file={picture}
          required={only}
          tools={tools}
          code={errorAt('picture.alt')}
          onChange={(alt) => onChange((now) => (now === null ? null : { ...now, alt }))}
        />
      )}
      {/* A slide that went back to words keeps its languages in view, so they can be removed. */}
      {picture !== null && (only || picture.languages.length > 0) ? (
        <LanguagePictures
          languages={picture.languages}
          tools={tools}
          errorAt={errorAt}
          onChange={(change) =>
            onChange((now) => (now === null ? null : { ...now, languages: change(now.languages) }))
          }
        />
      ) : null}
      {choosing ? (
        <ReadyPictureDialog
          value={picture !== null && isReadyPicture(picture.ref) ? picture.ref : ''}
          onClose={() => setChoosing(false)}
          onChoose={(ref) => {
            put(ref);
            setChoosing(false);
          }}
        />
      ) : null}
    </fieldset>
  );
}

function AltField({
  file,
  language,
  required,
  tools,
  code,
  onChange,
}: {
  readonly file: PictureFile;
  readonly language?: string;
  /** Nothing else of the slide says what it is about. */
  readonly required: boolean;
  readonly tools: SliderTools;
  readonly code: SliderCode | undefined;
  readonly onChange: (alt: string) => void;
}) {
  const t = useTranslations('content.sliders');
  return (
    <TextField
      label={language === undefined ? t('picture.alt') : t('picture.alt-language', { language })}
      {...(required ? {} : { optionalLabel: t('optional') })}
      value={file.alt ?? ''}
      autoComplete="off"
      disabled={tools.disabled}
      help={required ? t('picture.alt-required') : t('picture.alt-help')}
      error={errorText(t, code, tools.limits.alt)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function ReadyPictureDialog({
  value,
  onChoose,
  onClose,
}: {
  readonly value: string;
  readonly onChoose: (ref: string) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.sliders');
  const names = useTranslations('content.slides.editor.image-key');
  const [chosen, setChosen] = useState(value);
  return (
    <Dialog
      open
      title={t('picture.ready-title')}
      onClose={onClose}
      actions={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button type="button" disabled={chosen === ''} onClick={() => onChoose(chosen)}>
            {t('picture.use')}
          </Button>
        </>
      }
    >
      <IconChoiceGrid
        large
        legend={t('picture.ready-legend')}
        name="ready-picture"
        value={chosen}
        options={READY_PICTURES.map((key) => ({
          value: key,
          label: names(key),
          glyph: <img src={readyPictureUrl(key)} alt="" className="size-14 object-contain" />,
        }))}
        onChange={setChosen}
      />
    </Dialog>
  );
}

/** The languages the Market writes in, read once; null while (or because) they are not known. */
export function useLanguageRead(): {
  readonly languages: readonly TranslationLanguage[] | null;
  /** The read failed, or this admin may not see them. */
  readonly failed: boolean;
} {
  const [read, setRead] = useState<ReturnType<typeof useLanguageRead>>({
    languages: null,
    failed: false,
  });
  useEffect(() => {
    let live = true;
    void callApi<{ readonly languages: readonly TranslationLanguage[] }>(
      'GET',
      TRANSLATION_LANGUAGES_PATH,
    ).then((answer) => {
      if (!live) return;
      setRead(
        answer.ok
          ? {
              languages: answer.body.languages.filter(({ state }) => state !== 'turned-off'),
              failed: false,
            }
          : { languages: null, failed: true },
      );
    });
    return () => {
      live = false;
    };
  }, []);
  return read;
}

function LanguagePictures({
  languages,
  tools,
  errorAt,
  onChange,
}: {
  readonly languages: readonly LanguagePicture[];
  readonly tools: SliderTools;
  readonly errorAt: (place: string) => SliderCode | undefined;
  readonly onChange: (
    change: (now: readonly LanguagePicture[]) => readonly LanguagePicture[],
  ) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.sliders');
  const upload = useUpload(tools);
  const { languages: known } = useLanguageRead();
  const removal = useConfirmRemove();
  const [picked, setPicked] = useState('');
  const nameOf = (code: string) =>
    languageLabel(known?.find((language) => language.code === code) ?? { code }, locale);
  const free = (known ?? []).filter(
    ({ code }) => !languages.some((entry) => entry.language === code),
  );
  const next = free.some(({ code }) => code === picked) ? picked : (free[0]?.code ?? '');
  const put = (language: string, ref: string) =>
    onChange((now) =>
      now.some((entry) => entry.language === language)
        ? now.map((entry) => (entry.language === language ? { ...entry, ref } : entry))
        : [...now, { language, ref, alt: null }],
    );
  const disabled = tools.disabled || upload.busy;

  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3">
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-fg">{t('picture.languages')}</span>
        <span className="text-sm text-fg-muted">{t('picture.languages-help')}</span>
      </div>
      {languages.map((entry, n) => (
        <div
          key={entry.language}
          role="group"
          aria-label={nameOf(entry.language)}
          className="flex min-w-0 flex-col gap-2 border-t border-line pt-3"
        >
          <span className="text-sm font-medium text-fg">{nameOf(entry.language)}</span>
          <div className="flex flex-wrap items-center gap-3">
            <Shown file={entry} tools={tools} />
            <UploadButton
              label={t('picture.replace')}
              disabled={disabled}
              onFile={(file) => upload.pick(file, 'wide', (ref) => put(entry.language, ref))}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={disabled}
              onClick={() =>
                removal.ask({
                  what: { name: t('picture.of-language', { language: nameOf(entry.language) }) },
                  effect: 'publish',
                  onConfirm: () =>
                    onChange((now) => now.filter(({ language }) => language !== entry.language)),
                })
              }
            >
              {t('picture.remove')}
            </Button>
          </div>
          <AltField
            file={entry}
            language={nameOf(entry.language)}
            required
            tools={tools}
            code={errorAt(`picture.languages[${n}].alt`)}
            onChange={(alt) =>
              onChange((now) =>
                now.map((each) => (each.language === entry.language ? { ...each, alt } : each)),
              )
            }
          />
        </div>
      ))}
      {free.length === 0 || languages.length >= tools.limits.languages ? null : (
        <div className="flex flex-wrap items-end gap-3 border-t border-line pt-3">
          <div className="min-w-40 flex-1">
            <Select
              label={t('picture.language')}
              value={next}
              disabled={disabled}
              options={free.map((each) => ({
                value: each.code,
                label: languageLabel(each, locale),
              }))}
              onChange={(event) => setPicked(event.target.value)}
            />
          </div>
          <UploadButton
            label={t('picture.upload')}
            disabled={disabled}
            onFile={(file) => upload.pick(file, 'wide', (ref) => put(next, ref))}
          />
        </div>
      )}
      {upload.busy ? (
        <span role="status" className="text-sm text-fg-muted">
          {upload.busyText}
        </span>
      ) : null}
      {upload.failure === null ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {upload.failure}
        </p>
      )}
      {upload.dialog}
      {removal.dialog}
    </div>
  );
}

/**
 * The slide's own picture for phones (PR 2.2): optional, tall, with its own point. Without one, a
 * phone shows the main picture cut around the main point.
 */
function PhonePictureField({
  picture,
  tools,
  errorAt,
  onChange,
}: {
  readonly picture: SlidePicture;
  readonly tools: SliderTools;
  readonly errorAt: (place: string) => SliderCode | undefined;
  readonly onChange: (change: (now: SlidePicture | null) => SlidePicture | null) => void;
}) {
  const t = useTranslations('content.sliders');
  const removal = useConfirmRemove();
  const upload = useUpload(tools);
  const { phone } = picture;
  const disabled = tools.disabled || upload.busy;
  const setPhone = (next: SlidePicture['phone']) =>
    onChange((now) => (now === null ? null : { ...now, phone: next }));
  const problem =
    upload.failure ?? errorText(t, errorAt('picture.phone') ?? errorAt('picture.phone.ref'));
  return (
    <div
      role="group"
      aria-label={t('picture.phone')}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3"
    >
      <div className="flex flex-col gap-0.5">
        <span className="text-sm font-medium text-fg">{t('picture.phone')}</span>
        <span className="text-sm text-fg-muted">{t('picture.phone-help')}</span>
      </div>
      {phone === null ? null : (
        <FocusField
          src={tools.phonePictureUrl(phone.ref)}
          focus={phone.focus}
          label={t('picture.phone-focus')}
          disabled={disabled}
          tall
          onChange={(focus) => setPhone({ ...phone, focus })}
        />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <UploadButton
          label={phone === null ? t('picture.phone-add') : t('picture.phone-replace')}
          disabled={disabled}
          onFile={(file) => upload.pick(file, 'tall', (ref) => setPhone({ ref, focus: CENTRE }))}
        />
        {phone === null ? null : (
          <Button
            type="button"
            variant="secondary"
            disabled={disabled}
            onClick={() =>
              removal.ask({
                what: { thing: 'phone-picture' },
                effect: 'publish',
                onConfirm: () => setPhone(null),
              })
            }
          >
            {t('picture.phone-remove')}
          </Button>
        )}
        {upload.busy ? (
          <span role="status" className="text-sm text-fg-muted">
            {upload.busyText}
          </span>
        ) : null}
      </div>
      {problem === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {problem}
        </p>
      )}
      {upload.dialog}
      {removal.dialog}
    </div>
  );
}
