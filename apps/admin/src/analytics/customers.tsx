import { GridItem } from '@mondapac/ui';
import type { CardProps } from '../dashboard/kpi-parts.tsx';
import { AbandonedCartsCard, ReviewsCard, ShoppingFunnelCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiSectionName } from '../dashboard/kpi-types.ts';
import { GuestSignUpsCard } from './guest-sign-ups.tsx';

/** What the Customers page reads of the KPI answer, and nothing else. */
export const CUSTOMERS_SECTIONS = [
  'shopping-funnel',
  'abandoned-carts',
  'reviews',
  'guest-sign-ups',
] as const satisfies readonly KpiSectionName[];

/**
 * The cards of Analytics > Customers. With both keys the carts sit under the funnel, beside the
 * reviews; with one of them the cards it opens share the row, so no half of the page is empty. The
 * result of the guest sign-up form has a row of its own under them.
 */
export function CustomersCards(cards: CardProps) {
  return (
    <>
      <ShoppingCards {...cards} />
      {cards.allowed.guestSignUps ? (
        <GridItem span={12}>
          <GuestSignUpsCard {...cards} />
        </GridItem>
      ) : null}
    </>
  );
}

function ShoppingCards(cards: CardProps) {
  const { orders, reviews } = cards.allowed;
  if (!reviews) {
    return (
      <>
        <GridItem span={6} tabletSpan={12}>
          <ShoppingFunnelCard {...cards} />
        </GridItem>
        <GridItem span={6} tabletSpan={12}>
          <AbandonedCartsCard {...cards} />
        </GridItem>
      </>
    );
  }
  return (
    <>
      {orders ? (
        <GridItem span={6} tabletSpan={12}>
          <div className="flex w-full min-w-0 flex-col gap-4">
            {/* The funnel takes the height the reviews have more; the carts keep their own. */}
            <div className="flex min-w-0 flex-1 empty:hidden">
              <ShoppingFunnelCard {...cards} />
            </div>
            <div className="flex min-w-0 empty:hidden">
              <AbandonedCartsCard {...cards} />
            </div>
          </div>
        </GridItem>
      ) : null}
      <GridItem span={orders ? 6 : 12} tabletSpan={12}>
        <ReviewsCard {...cards} />
      </GridItem>
    </>
  );
}
