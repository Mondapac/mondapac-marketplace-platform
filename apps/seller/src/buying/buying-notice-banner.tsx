import { Banner, LinkButton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { formatInstant } from '../catalog/format.ts';
import { GST_STATUS_HREF } from '../gst-status/types.ts';
import type { BuyingNoticeView } from './types.ts';

/**
 * Why buyers cannot buy from the store, or that the business register contradicts its GST status,
 * which stops nothing or closes the store on a date (ADR-0073 decisions 3.7 and 3.8), and what settles it. An admin records the
 * evidence, so the way out is an email with a document. Buyers are never told the reason.
 */
export function BuyingNoticeBanner({
  notice,
  zone,
  supportEmail,
  canReport = false,
}: {
  readonly notice: BuyingNoticeView;
  /** The seller's own zone, in which the last day is read; null when unknown. */
  readonly zone: string | null;
  /** Empty shows no link. */
  readonly supportEmail: string;
  /** The owner's own page about the GST status is open to this person. */
  readonly canReport?: boolean;
}) {
  const t = useTranslations('buying');
  const locale = useLocale();
  const date =
    notice.state === 'warning' ? formatInstant(notice.settleBy, locale, zone ?? undefined) : '';
  const todo =
    notice.state === 'warning'
      ? 'warning'
      : notice.reason === 'not-registered'
        ? 'registered'
        : notice.reason === 'difference-overdue'
          ? 'warning'
          : 'send';
  const title =
    notice.state === 'closed'
      ? t('closed.title')
      : t(notice.overdue ? 'warning.title-late' : 'warning.title', { date });
  return (
    <Banner tone={notice.state === 'closed' ? 'critical' : 'attention'} title={title}>
      <div className="mt-1 flex flex-col gap-2">
        <p className="m-0">
          {notice.state === 'closed'
            ? t(`closed.${notice.reason}`)
            : t(
                notice.closes
                  ? 'warning.body-closes'
                  : notice.overdue
                    ? 'warning.body-late'
                    : 'warning.body',
              )}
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
        {canReport ? (
          <div>
            <LinkButton variant="secondary" href={GST_STATUS_HREF}>
              {t('page')}
            </LinkButton>
          </div>
        ) : null}
      </div>
    </Banner>
  );
}
