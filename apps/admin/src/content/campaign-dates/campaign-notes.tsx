'use client';

import { Badge, Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { shortDateInZone, shortInstantInZone } from '../../shared/format.ts';
import {
  createContentCampaignsStore,
  isHidden,
  namedCampaigns,
  type CampaignsValue,
  type ContentCampaignsStore,
  type DatedContentKind,
  type HoldingCampaign,
} from './content-campaigns.ts';

/** The campaigns that decide when one piece shows; null while there is no piece to ask about. */
export function useCampaignsOf(store: ContentCampaignsStore, id: string | null): CampaignsValue {
  useEffect(() => {
    if (id !== null) store.want(id);
  }, [store, id]);
  return useSyncExternalStore(
    store.subscribe,
    () => (id === null ? null : store.get(id)),
    () => 'loading' as const,
  );
}

/** The same for the slides of a slider: each by its id. */
export function useCampaignsOfMany(
  store: ContentCampaignsStore,
  ids: readonly string[],
): (id: string) => CampaignsValue {
  useEffect(() => {
    for (const id of ids) store.want(id);
  }, [store, ids]);
  useSyncExternalStore(store.subscribe, store.version, () => 0);
  return store.get;
}

/** The store of one editor, read once when the page opens. */
export function useContentCampaigns(kind: DatedContentKind): ContentCampaignsStore {
  const [store] = useState(() => createContentCampaignsStore(kind));
  return store;
}

/** Beside a status such as Live: a campaign keeps the piece off the site now. */
export function HiddenByCampaignBadge({ value }: { readonly value: CampaignsValue }) {
  const t = useTranslations('content.campaign-dates');
  return isHidden(value) ? <Badge tone="attention">{t('hidden')}</Badge> : null;
}

function useCampaignText(zone: string) {
  const t = useTranslations('content.campaign-dates');
  const locale = useLocale();
  return ({ name, state, startsAt, endsAt }: HoldingCampaign) =>
    t(`line.${state}`, {
      name,
      from: shortInstantInZone(startsAt, locale, zone, true),
      to: shortInstantInZone(endsAt, locale, zone, true),
    });
}

/** In a row of a list: hidden now, by which campaign and since or until when; nothing when buyers see it. */
export function HiddenByCampaignNote({
  value,
  zone,
}: {
  readonly value: CampaignsValue;
  readonly zone: string;
}) {
  const t = useTranslations('content.campaign-dates');
  const locale = useLocale();
  if (value === 'failed') {
    return <span className="text-sm text-fg-muted">{t('failed-short')}</span>;
  }
  if (!isHidden(value)) return null;
  const [campaign] = namedCampaigns(value);
  return (
    <>
      <HiddenByCampaignBadge value={value} />
      {campaign === undefined ? null : (
        <span className="text-sm wrap-anywhere text-fg-muted">
          {t(campaign.state === 'SCHEDULED' ? 'row.SCHEDULED' : 'row.ENDED', {
            name: campaign.name,
            day: shortDateInZone(
              campaign.state === 'SCHEDULED' ? campaign.startsAt : campaign.endsAt,
              locale,
              zone,
              true,
            ),
          })}
        </span>
      )}
    </>
  );
}

/** The note of a row that asks for itself: a row of a super list. */
export function HiddenByCampaign({
  store,
  id,
  zone,
}: {
  readonly store: ContentCampaignsStore;
  readonly id: string;
  readonly zone: string;
}) {
  return <HiddenByCampaignNote value={useCampaignsOf(store, id)} zone={zone} />;
}

/**
 * In an editor: a campaign sets when buyers see the piece, which campaign and when, and whether
 * they see it now. Nothing when no planned campaign holds it.
 */
export function CampaignDatesNote({
  kind,
  value,
  zone,
  canOpen,
}: {
  readonly kind: DatedContentKind;
  readonly value: CampaignsValue;
  readonly zone: string;
  /** Holds `marketing.campaign.view`: the campaign's name opens its page. */
  readonly canOpen: boolean;
}) {
  const t = useTranslations('content.campaign-dates');
  const text = useCampaignText(zone);
  if (value === null || value === 'loading') return null;
  if (value === 'failed') return <Banner tone="attention">{t('failed')}</Banner>;
  const named = namedCampaigns(value);
  const state = named[0]?.state ?? 'ENDED';
  return (
    <Banner
      tone={value.hidden ? 'attention' : 'info'}
      title={t(`title.${state}`, { kind, count: named.length })}
    >
      <ul className="m-0 list-none p-0">
        {named.map((campaign) => (
          <li key={campaign.id} className="wrap-anywhere">
            {text(campaign)}
            {canOpen ? (
              <>
                {' '}
                <a
                  href={`/campaigns/${encodeURIComponent(campaign.id)}`}
                  aria-label={t('open-named', { name: campaign.name })}
                  className="font-semibold text-link underline-offset-2 hover:underline"
                >
                  {t('open')}
                </a>
              </>
            ) : null}
          </li>
        ))}
      </ul>
      <p className="m-0 mt-2">{t(`body.${state}`, { kind })}</p>
    </Banner>
  );
}
