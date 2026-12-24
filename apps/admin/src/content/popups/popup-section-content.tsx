'use client';

import { SwitchRow, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { PopupButtonPath } from './popup-button-path.tsx';
import { CountedHelp, EditorCard, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { PopupDesignFields, PopupPictureFields, type PopupPictureTools } from './popup-picture.tsx';
import {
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
 * the picture opens and "Not now" instead of the words.
 */
export function PopupContentSection({
  form,
  baseline,
  errorOf,
  change,
  categories,
  disabled,
  pictures,
}: PopupSectionProps & {
  readonly categories: SiteCategories;
  readonly disabled: boolean;
  readonly pictures: PopupPictureTools;
}) {
  const t = useTranslations('content.popups.editor');
  const tformat = useTranslations('content.popups.format');
  const start = (
    <>
      <p className="m-0 text-sm text-fg">
        {t('format-fixed', {
          format: form.layout === 'picture' ? t('format-picture') : tformat(form.format),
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
      <EditorCard section="content" title={t('section.content')}>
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
      </EditorCard>
    );
  }
  return (
    <EditorCard section="content" title={t('section.content')}>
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
        <PopupPictureFields
          form={form}
          baseline={baseline}
          errorOf={errorOf}
          change={change}
          disabled={disabled}
          tools={pictures}
        />
      )}
    </EditorCard>
  );
}
