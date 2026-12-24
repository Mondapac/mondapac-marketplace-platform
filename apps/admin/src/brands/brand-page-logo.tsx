'use client';

import { Button, FileButton, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { BrandHeaderFocus } from './brand-header-focus.tsx';
import type { BrandTabProps } from './brand-page-fields.ts';
import { ALT_MAX, IMAGE_ACCEPT, previewUrl, type BrandSlot } from './types.ts';

/**
 * The Logo & header tab of the brand page: the logo with its description for screen readers, and
 * the header picture with the point that stays in view. A picture is uploaded when chosen (the page
 * does it) and takes effect only when the page is saved.
 */
export function BrandLogoTab({
  form,
  set,
  errorOf,
  editable,
  busy,
  uploading,
  onPick,
}: BrandTabProps & {
  /** A save or an upload is under way: the buttons wait. */
  readonly busy: boolean;
  readonly uploading: BrandSlot | null;
  readonly onPick: (slot: BrandSlot, files: FileList | null) => void;
}) {
  const t = useTranslations('brands.page');
  const tf = useTranslations('brands.form');
  const removal = useConfirmRemove();

  const pictureRow = (slot: BrandSlot) => {
    const picture = form[slot];
    const loading = uploading === slot;
    const error = errorOf(slot);
    const helpId = `brand-${slot}-help`;
    const errorId = `brand-${slot}-error`;
    return (
      <div className="flex flex-col gap-2" role="group" aria-labelledby={`brand-${slot}-label`}>
        <span id={`brand-${slot}-label`} className="text-sm font-medium text-fg">
          {t(`picture.${slot}.label`)}
        </span>
        {picture === null ? (
          <span className="text-sm text-fg-muted">{t('picture.none')}</span>
        ) : slot === 'header' ? (
          <BrandHeaderFocus
            header={picture}
            logo={form.logo}
            name={form.name.trim()}
            focus={form.headerFocus}
            editable={editable}
            error={errorOf('headerFocus')}
            onChange={(focus) => set('headerFocus', focus)}
          />
        ) : (
          <img
            src={previewUrl(slot, picture.imageId)}
            alt={t('picture.logo.preview')}
            className="max-h-24 max-w-48 self-start rounded-md border border-line bg-surface p-2"
          />
        )}
        <p id={helpId} className="m-0 text-sm text-fg-muted">
          {t(`picture.${slot}.help`)}
        </p>
        {editable ? (
          <div className="flex flex-wrap items-center gap-2">
            <FileButton
              accept={IMAGE_ACCEPT}
              data-ready={slot}
              disabled={busy}
              aria-describedby={error === undefined ? helpId : `${helpId} ${errorId}`}
              aria-invalid={error === undefined ? undefined : true}
              onFiles={(files) => onPick(slot, files)}
            >
              {loading
                ? t('picture.uploading')
                : picture === null
                  ? t(`picture.${slot}.choose`)
                  : t('picture.replace')}
            </FileButton>
            {picture === null ? null : (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  removal.ask({
                    what: { thing: slot },
                    effect: 'save',
                    onConfirm: () => set(slot, null),
                  })
                }
              >
                {t('picture.remove')}
              </Button>
            )}
          </div>
        ) : null}
        {error === undefined ? null : (
          <p id={errorId} className="m-0 text-sm text-critical-fg" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  };

  return (
    <div className="flex max-w-2xl flex-col gap-6">
      {removal.dialog}
      <div className="flex flex-col gap-4">
        {pictureRow('logo')}
        <TextField
          name="logoAlt"
          label={tf('logo-alt')}
          help={tf('logo-alt-help')}
          value={form.logoAlt}
          maxLength={ALT_MAX}
          readOnly={!editable}
          disabled={form.logo === null}
          error={errorOf('logoAlt')}
          autoComplete="off"
          onChange={(event) => set('logoAlt', event.target.value)}
        />
      </div>
      {pictureRow('header')}
    </div>
  );
}
