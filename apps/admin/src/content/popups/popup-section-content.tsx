'use client';

import { Select, SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { PopupButtonPath } from './popup-button-path.tsx';
import { CountedHelp, EditorCard, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import {
  ALT_MAX,
  BODY_MAX,
  CTA_MAX,
  EYEBROW_MAX,
  HEADLINE_MAX,
  IMAGE_KEYS,
  NAME_MAX,
  POPUP_ALIGNMENTS,
} from './popup-types.ts';

/**
 * What buyers read, and the name only admins see. The format was chosen when the popup was started
 * and cannot be changed; a top bar has no small line, text, picture or "No thanks", and is the only
 * one with a choice of where its text stands. `translations` stands under the fields and stays usable
 * where they are read-only: a translator needs no popup permission to edit.
 */
export function PopupContentSection({
  form,
  baseline,
  errorOf,
  change,
  categories,
  disabled,
  translations,
}: PopupSectionProps & {
  readonly categories: SiteCategories;
  readonly disabled: boolean;
  readonly translations: ReactNode;
}) {
  const t = useTranslations('content.popups.editor');
  const tformat = useTranslations('content.popups.format');
  return (
    <ContentCard title={t('section.content')} disabled={disabled} translations={translations}>
      <p className="m-0 text-sm text-fg">{t('format-fixed', { format: tformat(form.format) })}</p>
      <TextField
        label={t('name')}
        value={form.internalName}
        autoComplete="off"
        error={errorOf('internalName')}
        help={<CountedHelp text={t('name-help')} value={form.internalName} max={NAME_MAX} />}
        onChange={(event) => change({ internalName: event.target.value }, 'internalName')}
      />
      {form.format === 'top-bar' ? null : (
        <TextField
          label={t('eyebrow')}
          optionalLabel={t('optional')}
          value={form.eyebrow}
          autoComplete="off"
          error={errorOf('eyebrow')}
          help={
            <CountedHelp
              text={t('eyebrow-help')}
              value={form.eyebrow}
              max={EYEBROW_MAX}
              warnNumbers
            />
          }
          onChange={(event) => change({ eyebrow: event.target.value }, 'eyebrow')}
        />
      )}
      <TextField
        label={t('headline')}
        value={form.headline}
        autoComplete="off"
        error={errorOf('headline')}
        help={
          <CountedHelp
            text={t('headline-help')}
            value={form.headline}
            max={HEADLINE_MAX}
            warnNumbers
          />
        }
        onChange={(event) => change({ headline: event.target.value }, 'headline')}
      />
      {form.format === 'top-bar' ? null : (
        <TextAreaField
          label={t('body')}
          optionalLabel={t('optional')}
          rows={3}
          value={form.body}
          error={errorOf('body')}
          help={<CountedHelp text={t('body-help')} value={form.body} max={BODY_MAX} warnNumbers />}
          onChange={(event) => change({ body: event.target.value }, 'body')}
        />
      )}
      <TextField
        label={t('cta')}
        value={form.ctaLabel}
        autoComplete="off"
        error={errorOf('ctaLabel')}
        help={<CountedHelp text={t('cta-help')} value={form.ctaLabel} max={CTA_MAX} warnNumbers />}
        onChange={(event) => change({ ctaLabel: event.target.value }, 'ctaLabel')}
      />
      <PopupButtonPath
        path={form.ctaPath}
        error={errorOf('ctaPath')}
        categories={categories}
        disabled={disabled}
        onChange={(ctaPath) => change({ ctaPath }, 'ctaPath')}
      />
      {form.format === 'top-bar' ? (
        <RadioCards
          legend={t('alignment')}
          value={form.alignment}
          options={POPUP_ALIGNMENTS.map((alignment) => ({
            value: alignment,
            label: t(`alignment-option.${alignment}`),
            help: t(`alignment-help.${alignment}`),
          }))}
          onChange={(alignment) => change({ alignment })}
        />
      ) : (
        <TextField
          label={t('dismiss')}
          optionalLabel={t('optional')}
          value={form.dismissLabel}
          autoComplete="off"
          error={errorOf('dismissLabel')}
          help={<CountedHelp text={t('dismiss-help')} value={form.dismissLabel} max={CTA_MAX} />}
          onChange={(event) => change({ dismissLabel: event.target.value }, 'dismissLabel')}
        />
      )}
      {form.format === 'top-bar' ? null : (
        <>
          <Select
            label={t('image')}
            placeholder={t('image-none')}
            value={form.imageRef}
            error={errorOf('imageRef')}
            help={t('image-help')}
            options={IMAGE_KEYS.map((key) => ({
              value: key,
              label: t(`image-key.${key}`),
            }))}
            onChange={(event) => change({ imageRef: event.target.value }, 'imageRef', 'alt')}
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
            </>
          )}
        </>
      )}
    </ContentCard>
  );
}

function ContentCard({
  title,
  disabled,
  translations,
  children,
}: {
  readonly title: string;
  readonly disabled: boolean;
  readonly translations: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <EditorCard section="content" title={title}>
      <fieldset disabled={disabled} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0">
        {children}
      </fieldset>
      {translations}
    </EditorCard>
  );
}
