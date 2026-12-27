import { Banner } from '@mondapac/ui';
import { formatDate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { lastDayOf, SELLER_TERMS_HREF, type TermsAsked } from './types.ts';

/** The part of the page where the owner accepts. */
export const ACCEPT_ID = 'accept';

/**
 * New Seller terms wait for the owner, or sales have stopped because nobody accepted them in time
 * (lawyer's answer 10). The owner gets the way to the terms; anyone else is told whom to ask.
 */
export function TermsNoticeBanner({
  asked,
  isOwner,
  now,
  onTermsPage = false,
}: {
  readonly asked: TermsAsked;
  readonly isOwner: boolean;
  /** Milliseconds since the epoch, read by the server. */
  readonly now: number;
  /** The terms are right below: the link goes to the box under them. */
  readonly onTermsPage?: boolean;
}) {
  const t = useTranslations('seller-terms.notice');
  const locale = useLocale();
  const stopped = asked.state === 'stopped';
  const late = Date.parse(asked.dueAt) <= now;
  return (
    <Banner
      tone={stopped ? 'critical' : 'attention'}
      title={
        stopped
          ? t('stopped')
          : late
            ? t('asked-late')
            : t('asked', { date: formatDate(lastDayOf(asked), locale, asked.timeZone) })
      }
    >
      <div className="mt-1 flex flex-col gap-2">
        <p className="m-0">
          {t(
            `${isOwner ? 'owner.' : ''}${
              stopped ? 'stopped-body' : asked.stops && !late ? 'asked-body-stops' : 'asked-body'
            }`,
          )}
        </p>
        {stopped || (asked.stops && !late) ? <p className="m-0">{t('still')}</p> : null}
        {!isOwner ? (
          <p className="m-0">{t('ask-owner')}</p>
        ) : onTermsPage ? (
          <p className="m-0 -mb-2">
            {/* The text between is long, also for an owner who has read it already. */}
            <a
              className="inline-flex min-h-11 items-center font-medium text-link underline"
              href={`#${ACCEPT_ID}`}
            >
              {t('go-to-accept')}
            </a>
          </p>
        ) : (
          <p className="m-0 -mb-2">
            <Link
              className="inline-flex min-h-11 items-center font-medium text-link underline"
              href={SELLER_TERMS_HREF}
            >
              {t('open')}
            </Link>
          </p>
        )}
      </div>
    </Banner>
  );
}
