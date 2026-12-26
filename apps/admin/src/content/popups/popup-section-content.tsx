'use client';

import { SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { PopupArtFields } from './popup-art.tsx';
import { PopupButtonPath } from './popup-button-path.tsx';
import { CountedHelp, EditorCard, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { BENEFIT_FIELDS } from './popup-form.ts';
import { PopupDesignFields, PopupPictureFields, type PopupPictureTools } from './popup-picture.tsx';
import {
  BENEFIT_MAX,
  BODY_MAX,
  CTA_MAX,
  EYEBROW_MAX,
  HEADLINE_MAX,
  NAME_MAX,
  POPUP_ALIGNMENTS,
} from './popup-types.ts';

/**
 * What buyers read, and the name only admins see. The format was chosen when the popup was started
 * and cannot be changed; a top bar has no small line, text, picture or "No thanks", and is the only
 * one with a choice of where its text stands. A picture-only popup has its designed picture, what
 * the picture opens and "Not now" instead of the words, and a
 * sign-up form has a title, a text and lines about what an account is good for, and maybe pictures: the
 * form itself is the site's own. `translations` stands under the fields
 * and stays usable where they are read-only: a translator needs no popup permission to edit.
 */
export function PopupContentSection({
  form,
  baseline,
  errorOf,
  change,
  categories,
  disabled,
  pictures,
  translations,
}: PopupSectionProps & {
  readonly categories: SiteCategories;
  readonly disabled: boolean;
  readonly pictures: PopupPictureTools;
  readonly translations: ReactNode;
}) {
  const t = useTranslations('content.popups.editor');
  const tformat = useTranslations('content.popups.format');
  const start = (
    <>
      <p className="m-0 text-sm text-fg">
        {t('format-fixed', {
          format: form.layout === 'card' ? tformat(form.format) : t(`format-${form.layout}`),
        })}
      </p>
      <TextField
        label={t('name')}
        value={form.internalName}
        autoComplete="off"
        error={errorOf('internalName')}
        help={<CountedHelp text={t('name-help')} value={form.internalName} max={NAME_MAX} />}
        onChange={(event) => change({ internalName: event.target.value }, 'internalName')}
      />
    </>
  );
  if (form.layout === 'picture') {
    return (
      <ContentCard title={t('section.content')} disabled={disabled} translations={translations}>
        {start}
        <PopupDesignFields
          form={form}
          errorOf={errorOf}
          change={change}
          disabled={disabled}
          tools={pictures}
        />
        <SwitchRow
          label={t('linked')}
          help={t('linked-help')}
          checked={form.linked}
          changed={form.linked !== baseline.linked}
          onCheckedChange={(linked) => change({ linked }, 'linkPath')}
        />
        {form.linked ? (
          <PopupButtonPath
            label={t('link-path')}
            path={form.linkPath}
            error={errorOf('linkPath')}
            categories={categories}
            disabled={disabled}
            onChange={(linkPath) => change({ linkPath }, 'linkPath')}
          />
        ) : null}
        <TextField
          label={t('not-now')}
          optionalLabel={t('optional')}
          value={form.dismissLabel}
          autoComplete="off"
          error={errorOf('dismissLabel')}
          help={<CountedHelp text={t('not-now-help')} value={form.dismissLabel} max={CTA_MAX} />}
          onChange={(event) => change({ dismissLabel: event.target.value }, 'dismissLabel')}
        />
      </ContentCard>
    );
  }
  // These words stay when a sign-up form is shown without its discount.
  const numbers =
    form.layout !== 'sign-up' ? 'offer' : form.offer === null ? 'sign-up' : 'sign-up-offer';
  const headline = (
    <TextField
      label={t('headline')}
      value={form.headline}
      autoComplete="off"
      error={errorOf('headline')}
      help={
        <CountedHelp
          text={t(form.layout === 'sign-up' ? 'headline-help-sign-up' : 'headline-help')}
          value={form.headline}
          max={HEADLINE_MAX}
          warnNumbers={numbers}
        />
      }
      onChange={(event) => change({ headline: event.target.value }, 'headline')}
    />
  );
  const body = (
    <TextAreaField
      label={t('body')}
      optionalLabel={t('optional')}
      rows={3}
      value={form.body}
      error={errorOf('body')}
      help={
        <CountedHelp text={t('body-help')} value={form.body} max={BODY_MAX} warnNumbers={numbers} />
      }
      onChange={(event) => change({ body: event.target.value }, 'body')}
    />
  );
  if (form.layout === 'sign-up') {
    return (
      <ContentCard title={t('section.content')} disabled={disabled} translations={translations}>
        {start}
        {headline}
        {body}
        <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
          <legend className="mb-1.5 p-0 text-sm font-medium text-fg">{t('benefits')}</legend>
          <p className="m-0 text-sm text-fg-muted">{t('benefits-help')}</p>
          {BENEFIT_FIELDS.map((field, index) => (
            <TextField
              key={field}
              label={t('benefit', { number: index + 1 })}
              optionalLabel={t('optional')}
              value={form.benefits[index] ?? ''}
              autoComplete="off"
              error={errorOf(field)}
              help={
                <CountedHelp
                  text={t('benefit-help')}
                  value={form.benefits[index] ?? ''}
                  max={BENEFIT_MAX}
                  warnNumbers={numbers}
                />
              }
              onChange={(event) =>
                // A line may be a problem only because of another one, so all are read again.
                change(
                  { benefits: form.benefits.with(index, event.target.value) },
                  ...BENEFIT_FIELDS,
                )
              }
            />
          ))}
        </fieldset>
        <TextField
          label={t('keep-browsing')}
          optionalLabel={t('optional')}
          value={form.dismissLabel}
          autoComplete="off"
          error={errorOf('dismissLabel')}
          help={
            <CountedHelp text={t('keep-browsing-help')} value={form.dismissLabel} max={CTA_MAX} />
          }
          onChange={(event) => change({ dismissLabel: event.target.value }, 'dismissLabel')}
        />
        <PopupArtFields
          form={form}
          baseline={baseline}
          errorOf={errorOf}
          change={change}
          disabled={disabled}
          tools={pictures}
        />
        <p className="m-0 text-sm text-fg-muted">{t('sign-up-own')}</p>
      </ContentCard>
    );
  }
  return (
    <ContentCard title={t('section.content')} disabled={disabled} translations={translations}>
      {start}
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
              warnNumbers={numbers}
            />
          }
          onChange={(event) => change({ eyebrow: event.target.value }, 'eyebrow')}
        />
      )}
      {headline}
      {form.format === 'top-bar' ? null : body}
      <TextField
        label={t('cta')}
        value={form.ctaLabel}
        autoComplete="off"
        error={errorOf('ctaLabel')}
        help={
          <CountedHelp
            text={t('cta-help')}
            value={form.ctaLabel}
            max={CTA_MAX}
            warnNumbers={numbers}
          />
        }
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
        <PopupPictureFields
          form={form}
          baseline={baseline}
          errorOf={errorOf}
          change={change}
          disabled={disabled}
          tools={pictures}
        />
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
