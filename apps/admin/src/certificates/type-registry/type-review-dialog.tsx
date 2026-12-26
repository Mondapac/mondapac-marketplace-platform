'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef } from 'react';
import { ConditionsLines } from './conditions-view.tsx';
import type { TypeProblem } from './errors.ts';
import { ImpactLine, useImpactCount } from './impact-count.tsx';
import { SaveProblem } from './issue-list.tsx';
import { TEXT_ARTWORK, type RulesDraft } from './type-fields.tsx';
import type { ActivityOption, TypeContent } from './types.ts';
import { languageName, listText, partsText } from '../../shared/intl.ts';

export interface NewTypeSummary {
  readonly code: string;
  readonly mode: string;
  readonly rules: RulesDraft;
  readonly termsByLocale: Readonly<Record<string, readonly string[]>>;
  /** What will be sent. */
  readonly content: TypeContent;
}

/** The one-line summary of a type's settings, shared by the review dialog and the proposed page. */
export function useSettingsLine() {
  const pageLocale = useLocale();
  const t = useTranslations('certificates.types.review');
  const tm = useTranslations('certificates.types.mode');
  const tb = useTranslations('certificates.types.basis');
  return (value: {
    readonly mode: string;
    readonly issuer: boolean;
    readonly document: boolean;
    readonly expiry: boolean;
    readonly basis: string;
    readonly icon: string;
  }) => {
    const needs = [
      value.issuer ? t('needs-issuer') : null,
      value.document ? t('needs-document') : null,
      value.expiry ? t('needs-expiry') : null,
    ].filter((part) => part !== null);
    return partsText(
      [
        tm.has(value.mode as never) ? tm(value.mode as never) : value.mode,
        needs.length === 0 ? t('needs-nothing') : t('needs', { list: listText(needs, pageLocale) }),
        t('default', {
          basis: tb.has(value.basis as never) ? tb(value.basis as never) : value.basis,
        }),
        value.icon === TEXT_ARTWORK ? t('text-badge') : value.icon,
      ],
      pageLocale,
    );
  };
}

/**
 * The last look before a new type is sent: the settings, the claim terms, how many published
 * texts they will match, and that a second admin decides. A failed count never blocks the send.
 */
export function TypeReviewDialog({
  summary,
  activities,
  csrfToken,
  pending,
  problem,
  onBack,
  onSend,
}: {
  readonly summary: NewTypeSummary;
  readonly activities: readonly ActivityOption[] | null;
  readonly csrfToken: string;
  readonly pending: boolean;
  readonly problem: TypeProblem | null;
  readonly onBack: () => void;
  readonly onSend: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('certificates.types.review');
  const back = useRef<HTMLButtonElement>(null);
  const line = useSettingsLine();
  const impact = useImpactCount(csrfToken, summary.code, summary.termsByLocale);
  return (
    <Dialog
      open
      title={t('title')}
      onClose={() => {
        if (!pending) onBack();
      }}
      initialFocus={back}
      actions={
        <>
          <Button ref={back} variant="secondary" disabled={pending} onClick={onBack}>
            {t('back')}
          </Button>
          <Button loading={pending} disabled={pending} onClick={onSend}>
            {t('send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="font-medium wrap-anywhere">
          <span dir="ltr">{summary.code}</span>
          {' · '}
          {line({
            mode: summary.mode,
            issuer: summary.rules.requiresIssuerRegistry,
            document: summary.rules.requiresDocument,
            expiry: summary.rules.requiresExpiry,
            basis: summary.rules.defaultBasis,
            icon: summary.rules.icon,
          })}
        </p>
        {Object.entries(summary.termsByLocale).map(([locale, terms]) => (
          <p key={locale} className="text-sm wrap-anywhere">
            {t('terms', { locale: languageName(locale, pageLocale) })}{' '}
            <span lang={locale} dir="auto">
              {terms.length === 0 ? t('terms-none') : listText(terms, pageLocale)}
            </span>
          </p>
        ))}
        <ConditionsLines content={summary.content} activities={activities} />
        <ImpactLine state={impact} context="send" />
        <Banner tone="info">{t('second-admin')}</Banner>
        <SaveProblem problem={problem} sent={summary.content} />
      </div>
    </Dialog>
  );
}
