'use client';

import { Badge, weeklyHoursText } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useWeeklyHoursWords } from '../i18n/kit-words.tsx';
import { formatInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import type { SellerCampaign } from './types.ts';

/** The most the campaign takes off one order: the lower of its two limits, or null for none. */
export function orderLimitOf(
  campaign: Pick<SellerCampaign, 'capMinor' | 'maxPerOrderMinor'>,
): string | null {
  const limits = [campaign.capMinor, campaign.maxPerOrderMinor].filter((limit) => limit !== null);
  return limits.reduce<string | null>(
    (least, limit) => (least === null || BigInt(limit) < BigInt(least) ? limit : least),
    null,
  );
}

/** Which of the store's products a campaign is for. */
function productsOf(
  { scope, count, groupIds }: SellerCampaign['eligible'],
  t: ReturnType<typeof useTranslations<'campaigns'>>,
): string {
  if (scope === 'ALL') return t('terms.products-all');
  if (scope === 'CATEGORIES') return t('terms.products-categories', { count: groupIds.length });
  if (scope === 'BRANDS') return t('terms.products-brands', { count: groupIds.length });
  return count === null ? t('terms.products-unknown') : t('terms.products', { count });
}

/** The discount and what each side pays of it, as the reader sees them. */
export function useCampaignWords(campaign: SellerCampaign, timeZone: string | null) {
  const t = useTranslations('campaigns');
  const locale = useLocale();
  const hoursWords = useWeeklyHoursWords();
  const { reward, currency } = campaign;
  const money = (minor: string) => formatMinor(minor, currency, locale);
  const percent = (bps: number) =>
    numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(bps / 10_000);
  // Of an amount, Mondapac's part is rounded down and the seller pays the rest, as at checkout.
  const amount = BigInt(reward.amountMinor ?? '0');
  const platformPart = (amount * BigInt(campaign.platformShareBps)) / 10_000n;
  const fixed = reward.kind === 'FIXED';
  return {
    money,
    percent,
    discount: fixed
      ? t('terms.off-each', { amount: money(amount.toString()) })
      : t('terms.off', { amount: percent(reward.bps ?? 0) }),
    youPay: fixed
      ? t('terms.of-each', { amount: money((amount - platformPart).toString()) })
      : t('terms.of-price', { amount: percent(campaign.sellerPaysBps ?? 0) }),
    mondapacPays: fixed
      ? t('terms.of-each', { amount: money(platformPart.toString()) })
      : t('terms.of-price', { amount: percent(campaign.platformPaysBps ?? 0) }),
    products: productsOf(campaign.eligible, t),
    starts: formatInstant(campaign.startsAt, locale, timeZone),
    ends:
      campaign.endsAt === null
        ? t('terms.no-end')
        : formatInstant(campaign.endsAt, locale, timeZone),
    hours: campaign.hours === null ? null : weeklyHoursText(campaign.hours, locale, hoursWords),
    instant: (iso: string) => formatInstant(iso, locale, timeZone),
  };
}

/** Whether the store is in, whether the campaign runs, and whether it is only a test. */
export function CampaignBadges({ campaign }: { readonly campaign: SellerCampaign }) {
  const t = useTranslations('campaigns.badge');
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {campaign.optedIn ? <Badge tone="success">{t('joined')}</Badge> : null}
      <Badge tone="info">{t(campaign.started ? 'running' : 'upcoming')}</Badge>
      {campaign.testMode ? <Badge tone="attention">{t('test')}</Badge> : null}
    </span>
  );
}
