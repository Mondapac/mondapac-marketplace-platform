import 'server-only';
import { EmptyState } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactElement, ReactNode } from 'react';
import {
  CAMPAIGNS_PATH,
  campaignOf,
  type SellerCampaign,
  type SellerCampaigns,
} from '../campaigns/types.ts';
import { catalogStateFor } from '../catalog/catalog-states.tsx';
import { panelHostFor } from './bff.ts';
import type { catalogGate } from './catalog-page.ts';
import { panelConfig } from './config.ts';
import { readSellerZone } from './seller-zone.ts';
import { SellerShell } from './seller-shell.tsx';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

const ACTIVE_ID = 's_campaigns';

export interface CampaignsPageReads {
  readonly session: SellerSession;
  /** The zone of the page's times (ADR-0005): the member's own, else the store's. */
  readonly zone: string | null;
  readonly campaigns: SellerCampaigns;
  /** The campaign the address names; null when the page asks for none. */
  readonly campaign: SellerCampaign | null;
  readonly marketId: string;
}

/**
 * A page of the shared campaigns behind its gate (approved sellers who hold the discounts key).
 * There is one read, the open campaigns: one that ended, was paused or is for other sellers is not
 * in it, so its address answers like an unknown one.
 */
export async function campaignsPage(
  gate: Awaited<ReturnType<typeof catalogGate>>,
  render: (reads: CampaignsPageReads) => ReactNode,
  campaignId?: string,
): Promise<ReactElement | null> {
  const t = await getTranslations();
  const title = t('campaigns.title');
  if (gate.kind !== 'ok') return catalogStateFor(gate, ACTIVE_ID, title);
  const { session } = gate;
  const shell = (content: ReactNode) => (
    <SellerShell session={session} activeId={ACTIVE_ID} title={title}>
      {content}
    </SellerShell>
  );
  const read = await serverGet<SellerCampaigns>(CAMPAIGNS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  // The list exists for every seller, so "not found" is the Market's switch.
  if (read.kind === 'not-found') {
    return shell(
      <EmptyState
        size="page"
        icon="tag"
        title={t('campaigns.off.title')}
        body={t('campaigns.off.body')}
      />,
    );
  }
  if (read.kind === 'forbidden') {
    return catalogStateFor({ kind: 'no-access', session }, ACTIVE_ID, title);
  }
  if (read.kind !== 'ok') return catalogStateFor({ kind: 'unavailable' }, ACTIVE_ID, title);
  const campaign = campaignId === undefined ? null : campaignOf(read.body, campaignId);
  if (campaignId !== undefined && campaign === null) {
    return catalogStateFor({ kind: 'not-found', session }, ACTIVE_ID, title);
  }
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const zone = session.timezone ?? (await readSellerZone());
  return shell(render({ session, zone, campaigns: read.body, campaign, marketId }));
}
