import 'server-only';
import { addressLines } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import type { PayoutAccount } from '../../payout/types.ts';
import { serverGet, type ServerGet } from '../../server/server-fetch.ts';
import type { SellerSession } from '../../server/session.ts';
import { supportEmail } from '../../server/support-email.ts';
import type { MyFile } from '../../setup/types.ts';
import type { StockLevelsView } from '../../stock/levels-types.ts';
import type { SourcesView } from '../../stock/types.ts';
import {
  STORE_HOURS_PATH,
  STORE_HOURS_VIEW_PERMISSION,
  storeHoursOf,
} from '../../store-hours/types.ts';
import { TEAM_ACCESS_PERMISSION } from '../../team/team-access-types.ts';
import type { Widget } from '../types.ts';
import { stepsOf, type OffersRead, type ProductsRead } from './steps.ts';
import type { GetReady } from './types.ts';

const VIEW_PRODUCTS = 'catalog.own-product.view';
/** Protected keys: only the Seller Owner's role holds them, never a role the owner makes. */
const OWNER_KEYS = [TEAM_ACCESS_PERMISSION, 'sellers.business-identity.edit'];
/** The API's largest keyset page. A new shop has a few offers; a live one is told by the counts. */
const OFFERS_READ = 50;
/** The notices wait for this card, so a slow read must not hold them. */
export const READ_TIMEOUT_MS = 5_000;

type Read<T> = Widget<T> | null;

async function read<T>(path: string): Promise<Read<T>> {
  return widgetOf(await serverGet<T>(path, { timeoutMs: READ_TIMEOUT_MS }));
}

function widgetOf<T>(answer: ServerGet<T>): Read<T> {
  if (answer.kind === 'ok') return { kind: 'ok', value: answer.body };
  if (answer.kind === 'signed-out') redirect('/session-ended');
  return answer.kind === 'forbidden' ? null : { kind: 'error' };
}

const mapped = <T, U>(widget: Read<T>, value: (body: T) => U): Read<U> =>
  widget?.kind === 'ok' ? { kind: 'ok', value: value(widget.value) } : widget;

/** On sale now, or once: a shop whose only offer was taken down is not a new shop. */
const hasSold = ({ counts, items }: OffersRead): boolean =>
  counts.published > 0 || items.some((offer) => offer.firstPublishedAt !== null);

async function readStock(offers: OffersRead): Promise<Read<readonly StockLevelsView[]>> {
  if (offers.items.length === 0) return null;
  const ids = offers.items.map((offer) => offer.offerId).join(',');
  return mapped(
    await read<{ readonly offers: readonly StockLevelsView[] }>(
      `inventory/seller/offer-stock?offerIds=${ids}`,
    ),
    (body) => body.offers,
  );
}

async function load(
  session: SellerSession,
  shared: {
    readonly payout: Promise<Read<PayoutAccount>> | null;
    readonly sources: Promise<Read<SourcesView>> | null;
  },
): Promise<GetReady | null> {
  // First alone: for a shop that already sells, this is the only read the card costs.
  const offers = await read<OffersRead>(`catalog/seller/offers?limit=${OFFERS_READ}`);
  if (offers?.kind !== 'ok' || hasSold(offers.value)) return null;
  const hoursKey = session.permissionKeys.includes(STORE_HOURS_VIEW_PERMISSION);
  const [hours, products, payout, file, sources, stock, support] = await Promise.all([
    hoursKey ? read<unknown>(STORE_HOURS_PATH) : null,
    read<ProductsRead>('catalog/seller/products?view=all&page=1&pageSize=25'),
    shared.payout,
    read<MyFile>('sellers/my-file'),
    shared.sources,
    readStock(offers.value),
    supportEmail(),
  ]);
  const view = hours?.kind === 'ok' ? storeHoursOf(hours.value) : null;
  const address = mapped(file, (body) => body.address);
  return {
    sellerId: session.sellerId,
    steps: stepsOf({
      secondFactorActive: session.secondFactorActive,
      // Switched off in this Market: nothing of store hours shows (ADR-0064 decision 10).
      hours:
        hours === null || view?.enabled === false
          ? null
          : view === null
            ? { kind: 'error' }
            : { kind: 'ok', value: view },
      offers: offers.value,
      products,
      payout,
      address,
      sources,
      stock,
    }),
    address: address?.kind === 'ok' ? addressLines(address.value) : null,
    supportEmail: support,
  };
}

/**
 * What "Get ready to sell" shows, or null: for anyone but the Seller Owner, once an offer is live,
 * and when the offers can't be read (nobody is told to get ready who may be selling already).
 */
export function readGetReady(
  session: SellerSession,
  shared: Parameters<typeof load>[1],
): Promise<GetReady | null> | null {
  const keys = session.permissionKeys;
  if (![...OWNER_KEYS, VIEW_PRODUCTS].every((key) => keys.includes(key))) return null;
  const answer = load(session, shared);
  // The page reads it while it streams; until then a rejection (the redirect) is not unhandled.
  answer.catch(() => undefined);
  return answer;
}
