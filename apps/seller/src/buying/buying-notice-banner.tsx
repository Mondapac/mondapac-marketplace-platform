import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../catalog/format.ts';
import type { BuyingNoticeView } from './types.ts';

/**
 * Why buyers cannot buy from the store, or until when they can, and what settles it (ADR-0073
 * decision 3.7). An admin records the evidence, so the way out is an email with a document. Buyers
 * are never told the reason.
 */
export function BuyingNoticeBanner({
  notice,
  zone,
  supportEmail,
}: {
  readonly notice: BuyingNoticeView;
  /** The seller's own zone, in which the last day is read; null when unknown. */
  readonly zone: string | null;
  /** Empty shows no link. */
  readonly supportEmail: string;
}) {
  const t = useTranslations('buying');
  const locale = useLocale();
  const date =
    notice.state === 'closing' ? formatInstant(notice.closesAt, locale, zone ?? undefined) : '';
  const todo =
    notice.state === 'closed' && notice.reason === 'not-registered' ? 'registered' : notice.state;
  return (
    <Banner
      tone={notice.state === 'closed' ? 'critical' : 'attention'}
      title={notice.state === 'closed' ? t('closed.title') : t('closing.title', { date })}
    >
      <div className="mt-1 flex flex-col gap-2">
        <p className="m-0">
          {notice.state === 'closed' ? t(`closed.${notice.reason}`) : t('closing.body', { date })}
        </p>
        <p className="m-0">{t(`todo.${todo}`)}</p>
        {notice.state === 'closed' ? <p className="m-0">{t('still')}</p> : null}
        {supportEmail === '' ? null : (
          <p className="m-0">
            <a
              className="inline-flex min-h-11 max-w-full items-center wrap-anywhere font-medium text-link underline"
              href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('subject'))}`}
            >
              {t('contact', { email: supportEmail })}
            </a>
          </p>
        )}
      </div>
    </Banner>
  );
}
