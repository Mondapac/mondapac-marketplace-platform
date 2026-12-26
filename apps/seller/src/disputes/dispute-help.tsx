import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { formatInstant } from '../catalog/format.ts';
import { shortId } from '../orders/status.ts';
import type { OwnDispute } from './types.ts';

/**
 * What an open dispute asks of the seller: the reason category, until when to contact us, and the
 * mail link that does it (a reply inside the panel is phase 5 of the seller panel upgrade).
 */
export function DisputeHelp({
  dispute,
  supportEmail,
  reference,
}: {
  readonly dispute: OwnDispute;
  /** Where "Contact us" writes to; empty shows no link. */
  readonly supportEmail: string;
  /** The order's reference (MP-…) where the page has it, so support finds the order at once. */
  readonly reference?: string | undefined;
}) {
  const t = useTranslations('disputes');
  const locale = useLocale();
  const zone = useTimeZone();
  const id = reference ?? shortId(dispute.sellerOrderId);
  const { reasonCategory, sellerDeadline } = dispute;
  // Outside a page the marks that keep the number whole on a right-to-left one are only noise.
  const subject = t('contact-subject', { id }).replace(/[\u2066-\u2069]/gu, '');
  return (
    <>
      {reasonCategory === null ? null : (
        <p>{t('reason-line', { reason: t(`reason.${reasonCategory}`) })}</p>
      )}
      {sellerDeadline === null ? null : (
        <p>
          {t(dispute.deadlinePassed ? 'contact-passed' : 'contact-by', {
            when: formatInstant(sellerDeadline, locale, zone),
          })}
        </p>
      )}
      {supportEmail === '' ? null : (
        <p>
          <a
            className="inline-flex min-h-6 items-center font-medium text-link underline"
            href={`mailto:${supportEmail}?subject=${encodeURIComponent(subject)}`}
            aria-label={t('contact-label', { id })}
          >
            {t('contact')}
          </a>
        </p>
      )}
    </>
  );
}
