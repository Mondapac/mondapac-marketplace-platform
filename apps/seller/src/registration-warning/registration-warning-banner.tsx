import { Banner } from '@mondapac/ui';
import { formatMoney } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { RegistrationWarningView } from './types.ts';

/**
 * That the store's sales come near the limit to register for GST, with the figures behind it. It is
 * information and never tax advice: it does not say that the seller must register, and closes nothing.
 */
export function RegistrationWarningBanner({
  warning,
  supportEmail,
}: {
  readonly warning: RegistrationWarningView;
  /** Empty shows no link. */
  readonly supportEmail: string;
}) {
  const t = useTranslations('registration-warning');
  const locale = useLocale();
  const { currency, projectedFromDays: days } = warning;
  const limit = formatMoney({ amount: warning.threshold, currency }, locale, {
    trailingZeroDisplay: 'stripIfInteger',
  });
  // Rounded down: an amount just below the limit never reads as the limit.
  const sales = (amount: string) =>
    formatMoney({ amount, currency }, locale, { maximumFractionDigits: 0, roundingMode: 'floor' });
  const strong = (words: ReactNode) => <strong className="font-semibold">{words}</strong>;
  return (
    <Banner tone="attention" title={t(`title.${warning.state}`, { limit })}>
      <div className="mt-1 flex flex-col gap-2">
        <p className="m-0">{t('rule', { limit })}</p>
        <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
          <li>{t.rich('last', { amount: sales(warning.lastTwelveMonths), strong })}</li>
          <li>{t.rich('next', { amount: sales(warning.nextTwelveMonths), days, strong })}</li>
        </ul>
        <p className="m-0">{t('advice')}</p>
        <p className="m-0">
          {t(warning.refundsSubtracted ? 'counted-after-refunds' : 'counted')} {t('elsewhere')}
        </p>
        <p className="m-0">{t('store')}</p>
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
