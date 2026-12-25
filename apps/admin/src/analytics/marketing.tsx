import { GridItem } from '@mondapac/ui';
import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../customers/types.ts';
import type { CardProps } from '../dashboard/kpi-parts.tsx';
import { DiscountCostCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiSectionName } from '../dashboard/kpi-types.ts';
import { PROMOTIONS_SETTINGS_VIEW } from '../promotions-settings/types.ts';
import { PROMOTIONS_VIEW } from '../promotions/types.ts';
import { CouponsCard } from './coupons.tsx';
import { NewBuyersCard } from './new-buyers.tsx';
import { RunningDiscountsCard } from './running-discounts.tsx';

/** What the Marketing page reads of the KPI answer; each new card adds its own section here. */
export const MARKETING_SECTIONS = [
  'discount-cost',
  'new-buyers',
  'running-discounts',
  'coupons',
] as const satisfies readonly KpiSectionName[];

/**
 * The cards of Analytics > Marketing. They all have the page's two keys; a link shows only with the
 * key of the page it opens.
 */
export function MarketingCards({
  permissionKeys,
  zone,
  ...cards
}: CardProps & {
  readonly permissionKeys: readonly string[];
  /** The IANA zone the page shows dates in. */
  readonly zone: string;
}) {
  const canOpenPromotions = permissionKeys.includes(PROMOTIONS_VIEW);
  return (
    <>
      <GridItem span={6} tabletSpan={12}>
        <DiscountCostCard {...cards} canOpenPromotions={canOpenPromotions} />
      </GridItem>
      <GridItem span={6} tabletSpan={12}>
        <NewBuyersCard {...cards} canOpenCustomers={permissionKeys.includes(CUSTOMERS_VIEW)} />
      </GridItem>
      <GridItem span={12}>
        <RunningDiscountsCard
          source={cards.source}
          allowed={cards.allowed}
          zone={zone}
          canOpenPromotions={canOpenPromotions}
          canOpenSettings={permissionKeys.includes(PROMOTIONS_SETTINGS_VIEW)}
        />
      </GridItem>
      <GridItem span={12}>
        <CouponsCard {...cards} canOpenCoupons={canOpenPromotions} />
      </GridItem>
    </>
  );
}
