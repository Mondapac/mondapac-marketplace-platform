'use client';

import { DataList, EmptyState, LinkButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { CampaignBadges, useCampaignWords } from './campaign-terms.tsx';
import { campaignHref, type SellerCampaign, type SellerCampaigns } from './types.ts';

function CampaignCard({
  campaign,
  timeZone,
}: {
  readonly campaign: SellerCampaign;
  readonly timeZone: string | null;
}) {
  const t = useTranslations('campaigns');
  const words = useCampaignWords(campaign, timeZone);
  return (
    <li className="flex min-w-0 flex-col gap-4 rounded-lg border border-line bg-surface p-5">
      <div className="flex flex-col items-start gap-2">
        <h3 className="font-semibold wrap-anywhere text-fg">
          <bdi>{campaign.name}</bdi>
        </h3>
        <CampaignBadges campaign={campaign} />
      </div>
      <p className="text-fg">{words.discount}</p>
      <DataList
        variant="totals"
        missing=""
        rows={[
          { label: t('terms.you-pay'), value: words.youPay },
          { label: t('terms.mondapac-pays'), value: words.mondapacPays },
          { label: t('terms.label-products'), value: words.products },
          { label: t('terms.starts'), value: words.starts },
          { label: t('terms.ends'), value: words.ends },
          ...(words.hours === null ? [] : [{ label: t('terms.hours'), value: words.hours }]),
        ]}
      />
      <div className="mt-auto">
        <LinkButton
          variant="secondary"
          href={campaignHref(campaign.id)}
          aria-label={t(campaign.optedIn ? 'list.open-name' : 'list.look-name', {
            name: campaign.name,
          })}
        >
          {t(campaign.optedIn ? 'list.open' : 'list.look')}
        </LinkButton>
      </div>
    </li>
  );
}

/**
 * The open campaigns Mondapac shares with sellers: those the store is in, then those it may join.
 * An admin opens a handful at a time, so this is no super list. Joining is on the campaign's own
 * page, beside what the store would receive.
 */
export function CampaignsList({
  campaigns,
  timeZone,
}: {
  readonly campaigns: SellerCampaigns;
  readonly timeZone: string | null;
}) {
  const t = useTranslations('campaigns.list');
  const id = useId();
  if (campaigns.joined.length + campaigns.available.length === 0) {
    return <EmptyState size="page" icon="tag" title={t('empty')} body={t('empty-body')} />;
  }
  return (
    <div className="flex flex-col gap-6">
      {(['joined', 'available'] as const).map((group) => (
        <section key={group} aria-labelledby={`${id}-${group}`} className="flex flex-col gap-3">
          <h2 id={`${id}-${group}`} className="text-lg font-semibold text-fg">
            {t(group)}
          </h2>
          {campaigns[group].length === 0 ? (
            <p className="text-fg-muted">{t(`${group}-none`)}</p>
          ) : (
            <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-2 xl:grid-cols-3">
              {campaigns[group].map((campaign) => (
                <CampaignCard key={campaign.id} campaign={campaign} timeZone={timeZone} />
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}
