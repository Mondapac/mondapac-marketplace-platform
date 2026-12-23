'use client';

import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { PopupFormState } from './popup-form.ts';
import type { PopupContent, PopupFormat, PopupOfferView } from './popup-types.ts';

type Device = 'desktop' | 'mobile';
const DEVICES: readonly Device[] = ['desktop', 'mobile'];

/** What the preview needs of a popup's content: the saved content, or the form as typed. */
export function previewContentOf(form: PopupFormState): PopupContent {
  const clean = (value: string): string | null => (value.trim() === '' ? null : value.trim());
  return {
    eyebrow: clean(form.eyebrow),
    headline: form.headline.trim(),
    body: clean(form.body),
    ctaLabel: form.ctaLabel.trim(),
    ctaPath: form.ctaPath.trim(),
    dismissLabel: clean(form.dismissLabel),
    image:
      form.imageRef === ''
        ? null
        : { ref: form.imageRef, alt: form.alt, decorative: form.decorative },
  };
}

/**
 * A static preview of the buyer popup: a modal in the middle of the page on a desktop, a bottom
 * sheet on a phone, or the top bar. The buyer component lives in another app (the panels never
 * import it), so this is a static copy of its layout, not the component.
 */
export function PopupPreview({
  format,
  content,
  offer,
  compact = false,
}: {
  readonly format: PopupFormat;
  readonly content: PopupContent | null;
  /** The linked offer, whose amount and terms the server wrote; undefined: none, or not read yet. */
  readonly offer?: PopupOfferView | undefined;
  /** A dialog's preview: the phone frame only, without the device switch or the note. */
  readonly compact?: boolean;
}) {
  const titleId = useId();
  const t = useTranslations('content.popups.preview');
  const images = useTranslations('content.popups.editor.image-key');
  const [chosen, setDevice] = useState<Device>('desktop');
  const device: Device = compact ? 'mobile' : chosen;
  const bar = format === 'top-bar';
  const headline = content?.headline.trim() ?? '';
  const body = content?.body?.trim() ?? '';
  const eyebrow = content?.eyebrow?.trim() ?? '';
  const cta = content?.ctaLabel.trim() ?? '';
  const dismiss = content?.dismissLabel?.trim() || t('dismiss-default');
  const image = content?.image ?? null;
  const offerText = offer?.offerText ?? null;
  const terms = offer?.terms ?? null;
  const amount =
    offerText === null ? null : (
      <p dir="auto" className="break-words text-xl font-semibold text-link">
        {offerText}
      </p>
    );
  return (
    <aside
      aria-labelledby={titleId}
      className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-surface p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId} className="text-base font-semibold">
          {t('title')}
        </h2>
        {compact || bar ? null : (
          <div role="group" aria-label={t('device')} className="flex gap-2">
            {DEVICES.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={device === option}
                onClick={() => setDevice(option)}
                className={`inline-flex h-(--mp-size-control-sm) min-w-12 items-center justify-center rounded-md border px-3 text-sm focus-visible:outline-2 focus-visible:outline-focus ${device === option ? 'border-accent bg-selected font-medium text-link' : 'border-line-control bg-surface text-fg hover:bg-muted'}`}
              >
                {t(`device-${option}`)}
              </button>
            ))}
          </div>
        )}
      </div>
      <div
        role="img"
        aria-label={t(bar ? 'frame-bar' : `frame-${device}`)}
        className={`relative mx-auto flex w-full min-w-0 overflow-hidden rounded-lg border border-line bg-muted ${bar ? 'max-w-3xl flex-col' : device === 'mobile' ? 'min-h-72 max-w-xs flex-col justify-end' : 'min-h-80 max-w-xl items-center justify-center'}`}
      >
        {bar ? (
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 bg-accent px-4 py-2 text-on-accent">
            <p dir="auto" className="min-w-0 flex-1 break-words text-sm font-medium">
              {headline === '' ? t('headline') : headline}
              {offerText === null ? null : (
                <span className="block break-words text-xs font-normal">
                  <strong>{offerText}</strong>
                  {terms === null ? null : ` · ${terms}`}
                </span>
              )}
            </p>
            {cta === '' ? null : (
              <span className="rounded-md border border-current px-3 py-0.5 text-sm font-medium">
                {cta}
              </span>
            )}
            <span aria-hidden="true" className="text-base">
              ×
            </span>
          </div>
        ) : (
          <div
            className={`flex min-w-0 flex-col gap-2 border border-line bg-surface p-4 text-fg shadow-md ${device === 'mobile' ? 'w-full rounded-t-xl' : 'w-80 rounded-xl'}`}
          >
            {image === null ? null : (
              <span className="flex h-20 items-center justify-center rounded-md bg-muted text-xs text-fg-muted">
                {images.has(image.ref) ? images(image.ref) : image.ref}
              </span>
            )}
            {eyebrow === '' ? null : (
              <span dir="auto" className="text-xs font-medium uppercase text-fg-muted">
                {eyebrow}
              </span>
            )}
            <p
              dir="auto"
              className={`break-words text-lg font-semibold ${headline === '' ? 'text-fg-muted' : ''}`}
            >
              {headline === '' ? t('headline') : headline}
            </p>
            {/* As the buyer site: the amount stands above the text on a phone, under it on a desktop. */}
            {device === 'mobile' ? amount : null}
            {body === '' ? null : (
              <p dir="auto" className="break-words text-sm">
                {body}
              </p>
            )}
            {device === 'mobile' ? null : amount}
            {cta === '' ? null : (
              <span className="inline-flex min-h-9 items-center justify-center rounded-md bg-accent px-3 text-sm font-medium text-on-accent">
                {cta}
              </span>
            )}
            <span dir="auto" className="text-center text-sm text-fg-muted underline">
              {dismiss}
            </span>
            {terms === null ? null : (
              <span dir="auto" className="break-words text-xs text-fg-muted">
                {terms}
              </span>
            )}
          </div>
        )}
      </div>
      {compact ? null : <p className="text-sm text-fg-muted">{t('note')}</p>}
    </aside>
  );
}
