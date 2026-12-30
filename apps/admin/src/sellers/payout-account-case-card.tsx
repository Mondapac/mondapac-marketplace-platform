import { Badge, Card, LoadError } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { dayInZone } from '../shared/format.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { PayoutAccountCase } from './payout-account-case-types.ts';

const TONE = {
  none: 'neutral',
  asked: 'attention',
  checking: 'info',
  stopped: 'critical',
} as const;

/**
 * "Payout account" on the Business tab of a seller (lawyer's answer 8): until when it has to be ready,
 * and what follows. The seller sets it up itself, so the only way on from here is its held money.
 */
export function PayoutAccountCaseCard({
  sellerId,
  view,
  canSeeHeldMoney,
}: {
  readonly sellerId: string;
  /** Null: not read. */
  readonly view: PayoutAccountCase | null;
  readonly canSeeHeldMoney: boolean;
}) {
  const t = useTranslations('sellers.payout-account-case');
  const locale = useLocale();
  const instant = useInstant();
  const words = ({ state, details }: PayoutAccountCase): readonly string[] => {
    if (details === null) return [t('none')];
    const { dueAt, timeZone, stops, pastDue, told, reviewSince, reviewAt } = details;
    const date = dayInZone(new Date(Date.parse(dueAt) - 1).toISOString(), locale, timeZone);
    const after =
      state === 'stopped' || state === 'checking'
        ? t(state, { date })
        : !pastDue
          ? t(stops ? 'stops' : 'reminder', { date })
          : t(stops && !told ? 'late-not-told' : 'late', { date });
    return [
      t('asked', { date: instant(details.openedAt) }),
      after,
      ...(told ? [] : [t('not-told')]),
      ...(reviewSince !== null
        ? [t('review', { date: instant(reviewSince) })]
        : reviewAt !== null && told
          ? [t('review-from', { date: dayInZone(reviewAt, locale, timeZone) })]
          : []),
    ];
  };
  return (
    <Card title={t('title')}>
      {view === null ? (
        <LoadError message={t('unavailable')} retryLabel={t('retry')} className="p-0" />
      ) : (
        <div className="flex flex-col gap-3">
          <div>
            <Badge tone={TONE[view.state]}>{t(`state.${view.state}`)}</Badge>
          </div>
          {words(view).map((line) => (
            <p key={line} className="m-0">
              {line}
            </p>
          ))}
          {canSeeHeldMoney && view.details !== null && view.details.reviewSince !== null ? (
            <p className="m-0">
              <Link
                className="inline-flex min-h-11 items-center font-medium text-link underline"
                href={`/held-money?sellerId=${encodeURIComponent(sellerId)}`}
              >
                {t('open-held')}
              </Link>
            </p>
          ) : null}
        </div>
      )}
    </Card>
  );
}
