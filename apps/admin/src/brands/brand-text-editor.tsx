'use client';

import { Badge, Button, InspectorPanel, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { When } from '../shared/when.tsx';
import type { BrandFormState } from './brand-form.ts';
import {
  TEXT_TONE,
  draftOf,
  englishNameOf,
  type LanguageRow,
  type SavedSource,
  type TextStatus,
} from './brand-texts.ts';
import { SUMMARY_MAX } from './types.ts';
import { partsText } from '../shared/intl.ts';

/**
 * The short description in one language, in a panel beside the languages table (full screen on a
 * phone): the source text to read, then the text in its own direction with its length. «Still
 * correct» keeps a translation although the source text changed. Done only closes the panel: the
 * text is saved with the page, by its Save bar, which a phone's full-screen panel repeats.
 */
export function BrandTextEditor({
  row,
  sourceRow,
  form,
  status,
  source,
  sourceChangedAt,
  staleCount,
  zone,
  editable,
  error,
  hasNextMissing,
  dirty,
  saving,
  saveLabel,
  onType,
  onConfirm,
  onClose,
  onNextMissing,
  onDiscard,
}: {
  readonly row: LanguageRow;
  readonly sourceRow: LanguageRow | null;
  readonly form: BrandFormState;
  /** Null for the source text itself. */
  readonly status: TextStatus | null;
  readonly source: SavedSource | null;
  readonly sourceChangedAt: string | null;
  readonly staleCount: number;
  readonly zone: string;
  readonly editable: boolean;
  readonly error: string | undefined;
  readonly hasNextMissing: boolean;
  /** The page has unsaved changes, in this text or elsewhere. */
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly saveLabel: string;
  readonly onType: (summary: string) => void;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly onNextMissing: () => void;
  readonly onDiscard: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('brands.page.translations');
  const tf = useTranslations('brands.form');
  const tb = useTranslations('settings.bar');
  const field = useRef<HTMLDivElement>(null);
  // The language confirmed in this panel: the button is gone, a line says what happened.
  const [confirmed, setConfirmed] = useState<string | null>(null);

  const nameOf = (each: LanguageRow | null) =>
    each === null || each.name === '' ? t('source-text') : englishNameOf(each);
  const language = nameOf(row);
  const value = row.isSource ? form.summary : draftOf(form, row.code).summary;
  const sourceUnsaved = source !== null && form.summary.trim() !== source.text.trim();
  const stale = status === 'needs-update';
  const type = (next: string) => {
    setConfirmed(null);
    onType(next);
  };

  return (
    <InspectorPanel
      title={row.englishName === null ? language : partsText([language, row.name], pageLocale)}
      subtitle={t('editor')}
      recordKey={row.code}
      closeLabel={t('close')}
      onClose={onClose}
      footer={
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-end gap-2">
            <Button
              variant={editable && (hasNextMissing || dirty) ? 'secondary' : 'primary'}
              className="whitespace-nowrap max-sm:flex-auto"
              onClick={onClose}
            >
              {editable ? t('done') : t('close')}
            </Button>
            {editable && hasNextMissing ? (
              <Button
                // With unsaved changes the one main button is Save (here on a phone, else the page's).
                variant={dirty ? 'secondary' : 'primary'}
                className="whitespace-nowrap max-sm:flex-auto"
                onClick={onNextMissing}
              >
                {t('done-next')}
              </Button>
            ) : null}
          </div>
          {editable && dirty ? (
            <div className="flex items-center gap-2 border-t border-line pt-3 sm:hidden">
              <span className="min-w-0 flex-1 text-sm text-fg-muted">{tb('unsaved')}</span>
              <Button variant="secondary" disabled={saving} onClick={onDiscard}>
                {tb('discard')}
              </Button>
              <Button type="submit" loading={saving}>
                {saveLabel}
              </Button>
            </div>
          ) : null}
        </div>
      }
    >
      <div ref={field} className="flex flex-col gap-4">
        {status === null ? null : (
          <div>
            <Badge tone={TEXT_TONE[status]}>{t(`status.${status}`)}</Badge>
          </div>
        )}
        {row.isSource ? null : (
          <section aria-label={t('source-of', { language: nameOf(sourceRow) })}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm font-medium text-fg">
                {t('source-of', { language: nameOf(sourceRow) })}
              </span>
              {sourceChangedAt === null ? null : (
                <span className="flex items-baseline gap-1 text-sm text-fg-muted">
                  {t('changed')} <When iso={sourceChangedAt} missing="—" zone={zone} />
                </span>
              )}
            </div>
            <p
              dir={sourceRow?.direction ?? 'auto'}
              lang={sourceRow?.code || undefined}
              className="m-0 mt-1.5 rounded-md border border-line bg-subtle px-3 py-2 whitespace-pre-line wrap-anywhere text-fg"
            >
              {form.summary.trim() === '' ? (
                <span className="text-fg-muted">{t('no-source')}</span>
              ) : (
                form.summary.trim()
              )}
            </p>
            <p role="status" className="m-0 mt-1.5 text-sm text-fg-muted">
              {confirmed === row.code
                ? t('confirmed')
                : stale
                  ? t(sourceUnsaved ? 'source-unsaved' : 'source-changed', {
                      language: nameOf(sourceRow),
                    })
                  : null}
            </p>
            {editable && stale && !sourceUnsaved ? (
              <Button
                variant="secondary"
                className="mt-2"
                onClick={() => {
                  onConfirm();
                  setConfirmed(row.code);
                  // The button goes away: the focus stays in the panel, on the text.
                  field.current?.querySelector('textarea')?.focus();
                }}
              >
                {t('still-correct')}
              </Button>
            ) : null}
          </section>
        )}
        <TextAreaField
          key={row.code}
          name={row.isSource ? 'summary' : `summary-${row.code}`}
          label={row.name === '' ? tf('summary') : t('field', { language })}
          optionalLabel={tf('optional')}
          {...(row.isSource ? { help: t('source-help') } : {})}
          rows={6}
          dir={row.direction}
          lang={row.code || undefined}
          value={value}
          maxLength={SUMMARY_MAX}
          counter={t('counter', { count: value.length, max: SUMMARY_MAX })}
          readOnly={!editable}
          error={error}
          onChange={(event) => type(event.target.value)}
        />
        {row.turnedOff ? <p className="m-0 text-sm text-fg-muted">{t('turned-off-help')}</p> : null}
        {row.isSource && staleCount > 0 ? (
          <p role="status" className="m-0 text-sm text-attention-fg">
            {t('will-need-update', { count: staleCount })}
          </p>
        ) : null}
      </div>
    </InspectorPanel>
  );
}
