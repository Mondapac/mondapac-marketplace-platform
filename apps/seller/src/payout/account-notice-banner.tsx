import { Banner } from '@mondapac/ui';
import { formatDate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import type { PayoutAccountAsked } from './account-notice-types.ts';
import { PAYOUT_ACCOUNT_PATH } from './types.ts';

/**
 * The store has paid orders and no payout account, or its sales have stopped for it (lawyer's answer
 * 8). The owner gets the way to the account; anyone else is told whom to ask.
 */
export function PayoutAccountNoticeBanner({
  asked,
  isOwner,
  onAccountPage = false,
  accountReady = false,
}: {
  readonly asked: PayoutAccountAsked;
  readonly isOwner: boolean;
  /** The account is right below: no link to it. */
  readonly onAccountPage?: boolean;
  /** The account works now, and the case ends within about 15 minutes: nothing is asked any more. */
  readonly accountReady?: boolean;
}) {
  const t = useTranslations('payout.notice');
  const locale = useLocale();
  const { state, stops, pastDue, inReview } = asked;
  const stopped = state === 'stopped';
  if (accountReady) {
    return stopped ? (
      <Banner tone="info" title={t('ready')}>
        <p className="m-0">{t('ready-body')}</p>
        {inReview ? <p className="m-0 mt-2">{t('review')}</p> : null}
      </Banner>
    ) : null;
  }
  const willStop = stops && !pastDue;
  const lastDay = new Date(Date.parse(asked.dueAt) - 1).toISOString();
  return (
    <Banner
      tone={stopped ? 'critical' : 'attention'}
      title={
        stopped
          ? t('stopped')
          : pastDue
            ? t('asked-late')
            : t('asked', { date: formatDate(lastDay, locale, asked.timeZone) })
      }
    >
      <div className="mt-1 flex flex-col gap-2">
        <p className="m-0">
          {t(stopped ? 'stopped-body' : willStop ? 'asked-body-stops' : 'asked-body')}
        </p>
        {inReview ? <p className="m-0">{t('review')}</p> : null}
        <p className="m-0">{t(stopped || willStop ? 'still' : 'money')}</p>
        {!isOwner ? (
          <p className="m-0">{t('ask-owner')}</p>
        ) : onAccountPage ? null : (
          <p className="m-0 -mb-2">
            <Link
              className="inline-flex min-h-11 items-center font-medium text-link underline"
              href={PAYOUT_ACCOUNT_PATH}
            >
              {t('open')}
            </Link>
          </p>
        )}
      </div>
    </Banner>
  );
}
