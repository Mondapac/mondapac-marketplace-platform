'use client';

import { Badge, Button, Dialog, Select } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { textIn, type FixedRow, type RequirementDraft } from './conditions.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';

/** What the preview shows; each has its own line under the title (`preview.note`). */
export type PreviewOf = 'draft' | 'published' | 'published-waiting' | 'inactive' | 'proposed';

export interface SellerPreviewType {
  readonly mode: string;
  readonly issuer: boolean;
  readonly names: Readonly<Record<string, string>>;
  readonly guides: Readonly<Record<string, string>>;
  readonly always: readonly FixedRow[];
  readonly requirements: readonly RequirementDraft[];
  /** The names of the activities that can apply; none is every seller. */
  readonly activities: readonly string[];
  /** Numbers as text; empty is no limit. */
  readonly maxValidity: string;
  readonly minDays: string;
}

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="m-0 text-sm font-semibold text-fg">{title}</h3>
      {children}
    </section>
  );
}

/**
 * "Preview as seller": what a seller reads before applying (design sample 6): the draft of a form,
 * saved or not, or the revision a type's page shows. The extra review checks are not in it: a seller never sees them.
 */
export function SellerPreviewButton({
  of = 'draft',
  type,
  locales,
  language: firstLanguage,
}: {
  readonly of?: PreviewOf;
  readonly type: SellerPreviewType;
  readonly locales: readonly string[];
  readonly language: string;
}) {
  const t = useTranslations('certificates.types.conditions');
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
        {t('preview.open')}
      </Button>
      {open ? (
        <SellerPreview
          of={of}
          type={type}
          locales={locales}
          firstLanguage={firstLanguage}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function SellerPreview({
  of,
  type,
  locales,
  firstLanguage,
  onClose,
}: {
  readonly of: PreviewOf;
  readonly type: SellerPreviewType;
  readonly locales: readonly string[];
  readonly firstLanguage: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('certificates.types.conditions');
  const pageLocale = useLocale();
  const [language, setLanguage] = useState(firstLanguage);
  const name = (type.names[language] ?? '').trim();
  const guide = (type.guides[language] ?? '').trim();
  const tag = (required: boolean) => (
    <Badge tone={required ? 'info' : 'neutral'}>
      {t(required ? 'required' : 'optional-answer')}
    </Badge>
  );
  return (
    <Dialog
      open
      title={t('preview.title')}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('preview.close')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4 text-sm">
        <p className="m-0 text-fg-muted">{t(`preview.note.${of}`)}</p>
        {locales.length > 1 ? (
          <Select
            label={t('language')}
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
            options={locales.map((locale) => ({
              value: locale,
              label: languageName(locale, pageLocale),
            }))}
          />
        ) : null}
        <div className="flex flex-col gap-1">
          <p
            className="m-0 text-base font-semibold text-fg wrap-anywhere"
            lang={language}
            dir="auto"
          >
            {name === '' ? t('preview.no-name') : name}
          </p>
          {guide === '' ? null : (
            <p className="m-0 whitespace-pre-line wrap-anywhere" lang={language} dir="auto">
              {guide}
            </p>
          )}
        </div>
        <Part title={t('who')}>
          <p className="m-0 wrap-anywhere">
            {type.activities.length === 0 ? t('everyone') : listText(type.activities, pageLocale)}
          </p>
        </Part>
        <Part title={t('preview.need')}>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {type.always.map((row) => (
              <li key={row} className="flex items-start justify-between gap-3">
                <span>
                  {t(`always.${row}`)}
                  {row === 'expiry' && type.minDays !== '' ? (
                    <span className="block text-fg-muted">
                      {t('preview.min-days', { days: type.minDays })}
                    </span>
                  ) : null}
                  {row === 'expiry' && type.maxValidity !== '' ? (
                    <span className="block text-fg-muted">
                      {t('preview.max-validity', { months: type.maxValidity })}
                    </span>
                  ) : null}
                </span>
                {tag(true)}
              </li>
            ))}
            {type.requirements.map((requirement) => {
              const own = requirement.locales[language];
              const text = own ?? textIn(requirement.locales, pageLocale);
              const labels = requirement.choices.map(
                (choice) => choice.labels[language] ?? textIn(choice.labels, pageLocale) ?? '',
              );
              return (
                <li key={requirement.key} className="flex items-start justify-between gap-3">
                  <span className="min-w-0 wrap-anywhere" dir="auto">
                    {text?.title}
                    {(text?.help ?? '') === '' ? null : (
                      <span className="block whitespace-pre-line text-fg-muted">{text?.help}</span>
                    )}
                    {labels.length === 0 ? null : (
                      <span className="block text-fg-muted">
                        {partsText(labels, pageLocale, ' / ')}
                      </span>
                    )}
                  </span>
                  {tag(requirement.required)}
                </li>
              );
            })}
          </ul>
        </Part>
        {type.mode !== 'SELF_DECLARATION' && type.issuer ? (
          <Part title={t('preview.issuers')}>
            <p className="m-0">{t('preview.issuers-note')}</p>
          </Part>
        ) : null}
      </div>
    </Dialog>
  );
}
