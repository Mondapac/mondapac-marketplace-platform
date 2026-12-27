'use client';

import { useLocale, useTranslations } from 'next-intl';
import { shortInstantInZone } from '../shared/format.ts';
import { PAYOUT_STATES, type PayoutState, type PayoutStep } from './types.ts';

/**
 * What a payout went through, the first step first: each with its time, the admin who approved it
 * and why it ended without paying (accounting 1.6). Read only.
 */
export function PayoutHistory({
  steps,
  zone,
  adminName,
  outcome,
}: {
  readonly steps: readonly PayoutStep[];
  readonly zone: string;
  readonly adminName: (id: string, name: string | null) => string;
  /** The payout's outcome in words: a payout ends once, so it belongs to the step that has one. */
  readonly outcome: string | null;
}) {
  const t = useTranslations('payouts.history');
  const locale = useLocale();
  if (steps.length === 0) return <p className="text-fg-muted">{t('none')}</p>;
  const text = (step: PayoutStep) => {
    if (step.state === 'approved' && step.adminId !== null) {
      return t.rich('approved-by', {
        name: adminName(step.adminId, step.adminName),
        bdi: (chunks) => <bdi title={step.adminId!}>{chunks}</bdi>,
      });
    }
    return (PAYOUT_STATES as readonly string[]).includes(step.state)
      ? t(`step.${step.state as PayoutState}`)
      : t('step.unknown');
  };
  return (
    // The role keeps the list a list in Safari, which drops it with `list-none`.
    <ol role="list" className="m-0 flex list-none flex-col gap-3 p-0">
      {steps.map((step, index) => (
        <li key={index} className="grid items-baseline gap-x-4 sm:grid-cols-[10rem_1fr]">
          <time dateTime={step.at} className="text-sm text-fg-muted tabular-nums">
            {shortInstantInZone(step.at, locale, zone)}
          </time>
          <span className="min-w-0">
            {text(step)}
            {step.outcomeCode === null || outcome === null ? null : (
              <span className="block text-sm text-fg-muted">{outcome}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
