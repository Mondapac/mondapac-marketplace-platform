import 'server-only';
import { EmptyState } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactElement, ReactNode } from 'react';
import { catalogStateFor } from '../catalog/catalog-states.tsx';
import {
  DISCOUNTS_OPTIONS_PATH,
  discountPath,
  type DiscountDetail,
  type FormOptions,
} from '../discounts/types.ts';
import { panelHostFor } from './bff.ts';
import { isUuid, type catalogGate } from './catalog-page.ts';
import { panelConfig } from './config.ts';
import { readSellerZone } from './seller-zone.ts';
import { SellerShell } from './seller-shell.tsx';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

const ACTIVE_ID = 's_discounts';

export interface DiscountsPageReads {
  readonly session: SellerSession;
  /** The zone of the page's times (ADR-0005): the member's own, else the store's. */
  readonly zone: string | null;
  readonly options: FormOptions;
  /** The discount the address names; null when the page asks for none. */
  readonly discount: DiscountDetail | null;
  readonly marketId: string;
}

/**
 * A page of the seller's discounts behind its gate (`catalogGate(DISCOUNTS_MANAGE)`: approved
 * sellers who hold the key): what every page
 * asks first (the form options, which also tell that discounts are off in the Market) and, with an
 * id, that discount. An unknown id and another seller's discount are one answer.
 */
export async function discountsPage(
  gate: Awaited<ReturnType<typeof catalogGate>>,
  render: (reads: DiscountsPageReads) => ReactNode,
  discountId?: string,
): Promise<ReactElement | null> {
  const t = await getTranslations();
  const title = t('discounts.title');
  if (gate.kind !== 'ok') return catalogStateFor(gate, ACTIVE_ID, title);
  const { session } = gate;
  const shell = (content: ReactNode) => (
    <SellerShell session={session} activeId={ACTIVE_ID} title={title}>
      {content}
    </SellerShell>
  );
  const wellFormed = discountId === undefined || isUuid(discountId);
  const [options, read] = await Promise.all([
    serverGet<FormOptions>(DISCOUNTS_OPTIONS_PATH),
    discountId === undefined || !wellFormed
      ? null
      : serverGet<DiscountDetail>(discountPath(discountId)),
  ]);
  if (options.kind === 'signed-out' || read?.kind === 'signed-out') redirect('/session-ended');
  // The options exist for every seller, so "not found" is the Market's switch.
  if (options.kind === 'not-found') {
    return shell(
      <EmptyState
        size="page"
        icon="tag"
        title={t('discounts.off.title')}
        body={t('discounts.off.body')}
      />,
    );
  }
  if (options.kind === 'forbidden' || read?.kind === 'forbidden') {
    return catalogStateFor({ kind: 'no-access', session }, ACTIVE_ID, title);
  }
  if (!wellFormed || read?.kind === 'not-found') {
    return catalogStateFor({ kind: 'not-found', session }, ACTIVE_ID, title);
  }
  if (options.kind !== 'ok' || (read !== null && read.kind !== 'ok')) {
    return catalogStateFor({ kind: 'unavailable' }, ACTIVE_ID, title);
  }
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const zone = session.timezone ?? (await readSellerZone());
  return shell(
    render({ session, zone, options: options.body, discount: read?.body ?? null, marketId }),
  );
}
