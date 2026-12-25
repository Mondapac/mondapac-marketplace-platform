import { addressLines } from '@mondapac/ui';
import type { PayoutAccount } from '../../payout/types.ts';
import { PAYOUT_ACCOUNT_PATH } from '../../payout/types.ts';
import type { StockLevelsView } from '../../stock/levels-types.ts';
import type { SourcesView } from '../../stock/types.ts';
import { STORE_HOURS_HREF, type StoreHoursView } from '../../store-hours/types.ts';
import type { Widget } from '../types.ts';
import type { GetReadyStep } from './types.ts';

/** `GET catalog/seller/offers?limit=…` (keyset mode), the part read here. */
export interface OffersRead {
  readonly items: readonly {
    readonly offerId: string;
    readonly status: string;
    /** Set for good once it has been on sale, also when it was taken down since. */
    readonly firstPublishedAt: string | null;
  }[];
  /** Every Offer of the seller, whatever the page. */
  readonly counts: {
    readonly draft: number;
    readonly pendingFirstPublish: number;
    readonly changesNeeded: number;
    readonly published: number;
  };
}

/** The tab counts of `GET catalog/seller/products`, the part read here. */
export interface ProductsRead {
  readonly counts: { readonly drafts: number; readonly inReview: number };
}

/** Each read as its own answer; null when the session may not make it: the step is left out. */
export interface StepReads {
  readonly secondFactorActive: boolean;
  readonly hours: Widget<StoreHoursView> | null;
  readonly offers: OffersRead;
  readonly products: Widget<ProductsRead> | null;
  readonly payout: Widget<PayoutAccount> | null;
  readonly address: Widget<Readonly<Record<string, string>> | null> | null;
  readonly sources: Widget<SourcesView> | null;
  /** The stock of the Offers read; null when it was not asked for. */
  readonly stock: Widget<readonly StockLevelsView[]> | null;
}

const PRODUCT_NEW = '/products/new';
const OFFERS = '/offers';

function twoStep(active: boolean): GetReadyStep {
  return active
    ? { id: 'two-step', state: 'done', text: 'done' }
    : {
        id: 'two-step',
        state: 'todo',
        text: 'todo',
        action: { href: '/account/security', label: 'turn-on' },
      };
}

function hours(read: Widget<StoreHoursView>): GetReadyStep {
  const action = { href: STORE_HOURS_HREF, label: 'set-hours' };
  if (read.kind === 'error') return { id: 'hours', state: 'unknown', text: 'todo', action };
  // No week of its own: the store follows the Market's hours, so it can sell, but nobody chose them.
  return read.value.week === null
    ? { id: 'hours', state: 'todo', text: 'todo', action }
    : { id: 'hours', state: 'done', text: 'done' };
}

function product(offers: OffersRead, products: Widget<ProductsRead>): GetReadyStep {
  if (products.kind === 'error') {
    return {
      id: 'product',
      state: 'unknown',
      text: 'todo',
      action: { href: '/products', label: 'open-products' },
    };
  }
  const { drafts, inReview } = products.value.counts;
  const { counts } = offers;
  const todo = (text: string, count: number, href: string): GetReadyStep => ({
    id: 'product',
    state: 'todo',
    text,
    count,
    action: { href, label: 'finish' },
  });
  // The Offers page opens on all offers, so a single one is opened itself.
  const offerHref = (status: string, count: number) => {
    const one = count === 1 ? offers.items.find((item) => item.status === status) : undefined;
    return one === undefined ? OFFERS : `${OFFERS}/${encodeURIComponent(one.offerId)}`;
  };
  // Asked back comes first: the seller waits for us in vain until it is answered.
  if (counts.changesNeeded > 0) {
    const href = offerHref('changes-needed', counts.changesNeeded);
    return {
      ...todo('changes', counts.changesNeeded, href),
      action: { href, label: href === OFFERS ? 'open-offers' : 'open-offer' },
    };
  }
  const waiting = counts.pendingFirstPublish;
  if (waiting > 0) return { id: 'product', state: 'done', text: 'checking', count: waiting };
  // A new product brings its own draft offer along, which cannot be sent before the product is
  // approved. Only a draft offer beyond those is ready to send.
  if (counts.draft > drafts) {
    return todo('offer-drafts', counts.draft, offerHref('draft', counts.draft));
  }
  // Approving a product does not send its offer: the seller comes back for that, and is told so.
  if (inReview > 0) {
    return { id: 'product', state: 'done', text: 'checking-product', count: inReview };
  }
  if (drafts > 0) return todo('drafts', drafts, '/products?view=drafts');
  return {
    id: 'product',
    state: 'todo',
    text: 'todo',
    action: { href: PRODUCT_NEW, label: 'add-product' },
  };
}

function payout(read: Widget<PayoutAccount>, secondFactorActive: boolean): GetReadyStep {
  const action = { href: PAYOUT_ACCOUNT_PATH, label: 'connect' };
  if (read.kind === 'error') return { id: 'payout', state: 'unknown', text: 'todo', action };
  if (read.value.ready) return { id: 'payout', state: 'done', text: 'done' };
  const { status, requirementsDue } = read.value;
  // Stripe has all it asked for and is checking it, or approved it and the waiting period runs.
  if (status === 'enabled') return { id: 'payout', state: 'waiting', text: 'waiting-period' };
  if (status === 'pending' && requirementsDue === 0) {
    return { id: 'payout', state: 'waiting', text: 'pending' };
  }
  // The payout page opens Stripe only with two-step sign-in on.
  if (!secondFactorActive) return { id: 'payout', state: 'waiting', text: 'two-step-first' };
  if (status === 'rejected' || status === 'restricted' || requirementsDue > 0) {
    return {
      id: 'payout',
      state: 'todo',
      text: status === 'rejected' ? 'rejected' : 'details',
      action: { href: PAYOUT_ACCOUNT_PATH, label: 'open-payout' },
    };
  }
  return { id: 'payout', state: 'todo', text: 'todo', action };
}

function pickup(read: Widget<Readonly<Record<string, string>> | null>): GetReadyStep {
  // Done only by the owner's own word, which the browser keeps (GetReadyChoice).
  return read.kind === 'ok' && addressLines(read.value) !== null
    ? { id: 'pickup', state: 'todo', text: 'todo' }
    : { id: 'pickup', state: 'unknown', text: 'todo' };
}

function stock(
  offers: OffersRead,
  sources: Widget<SourcesView> | null,
  read: Widget<readonly StockLevelsView[]> | null,
): GetReadyStep {
  if (sources?.kind === 'ok' && sources.value.sources.length === 0) {
    return {
      id: 'stock',
      state: 'todo',
      text: 'location-first',
      action: { href: '/settings/stock-locations', label: 'add-location' },
    };
  }
  const first = offers.items[0];
  if (first === undefined) return { id: 'stock', state: 'waiting', text: 'product-first' };
  const action = {
    href:
      offers.items.length === 1 ? `${OFFERS}/${encodeURIComponent(first.offerId)}/stock` : OFFERS,
    label: 'add-stock',
  };
  if (read?.kind !== 'ok') return { id: 'stock', state: 'unknown', text: 'todo', action };
  const some = read.value.some((offer) =>
    offer.variants.some((variant) =>
      variant.sources.some((cell) => !cell.retired && cell.onHand > 0),
    ),
  );
  return some
    ? { id: 'stock', state: 'done', text: 'done' }
    : { id: 'stock', state: 'todo', text: 'todo', action };
}

/** The steps in the order of `STEP_IDS`, without those the session may not read. */
export function stepsOf(reads: StepReads): readonly GetReadyStep[] {
  return [
    twoStep(reads.secondFactorActive),
    ...(reads.hours === null ? [] : [hours(reads.hours)]),
    ...(reads.products === null ? [] : [product(reads.offers, reads.products)]),
    ...(reads.payout === null ? [] : [payout(reads.payout, reads.secondFactorActive)]),
    ...(reads.address === null ? [] : [pickup(reads.address)]),
    ...(reads.sources === null ? [] : [stock(reads.offers, reads.sources, reads.stock)]),
  ];
}
