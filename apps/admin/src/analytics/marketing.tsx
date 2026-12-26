import { GridItem } from '@mondapac/ui';
import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../customers/types.ts';
import type { CardProps } from '../dashboard/kpi-parts.tsx';
import { DiscountCostCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiSectionName } from '../dashboard/kpi-types.ts';
import { PROMOTIONS_SETTINGS_VIEW } from '../promotions-settings/types.ts';
import { PROMOTIONS_VIEW } from '../promotions/types.ts';
import { CampaignLinkSalesCard } from './campaign-link-sales.tsx';
import { CouponsCard } from './coupons.tsx';
import { NewBuyersCard } from './new-buyers.tsx';
import { POINTS_MEMBER_VIEW, PointsProgramCard } from './points-program.tsx';
import { ReferralsCard } from './referrals.tsx';
import { RunningDiscountsCard } from './running-discounts.tsx';

/** What the Marketing page reads of the KPI answer; each new card adds its own section here. */
export const MARKETING_SECTIONS = [
  'discount-cost',
  'new-buyers',
  'running-discounts',
  'coupons',
  'campaign-link-sales',
  'friend-referrals',
  'shop-referrals',
  'points-program',
] as const satisfies readonly KpiSectionName[];

/**
 * The cards of Analytics > Marketing. They all have the page's two keys, the sales by campaign link
 * also the campaigns key, each half of Referrals the key of its page and the points program that of
 * its report; a link shows only with the key of the page it opens.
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
  // Three cards in the first row from 1280 px; two, and no hole, without the campaigns key.
  const top = {
    span: 6,
    tabletSpan: 12,
    ...(cards.allowed.campaignLinks ? { className: 'xl:col-span-4' } : {}),
  } as const;
  const canOpenPromotions = permissionKeys.includes(PROMOTIONS_VIEW);
  return (
    <>
      <GridItem {...top}>
        <DiscountCostCard {...cards} canOpenPromotions={canOpenPromotions} />
      </GridItem>
      <GridItem {...top}>
        <NewBuyersCard {...cards} canOpenCustomers={permissionKeys.includes(CUSTOMERS_VIEW)} />
      </GridItem>
      {cards.allowed.campaignLinks ? (
        <GridItem span={12} className="xl:col-span-4">
          <CampaignLinkSalesCard source={cards.source} allowed={cards.allowed} />
        </GridItem>
      ) : null}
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
      {cards.allowed.friendReferrals || cards.allowed.shopReferrals ? (
        <GridItem span={12}>
          <ReferralsCard source={cards.source} allowed={cards.allowed} />
        </GridItem>
      ) : null}
      {cards.allowed.pointsProgram ? (
        <GridItem span={12}>
          <PointsProgramCard
            source={cards.source}
            allowed={cards.allowed}
            canOpenMembers={permissionKeys.includes(POINTS_MEMBER_VIEW)}
          />
        </GridItem>
      ) : null}
    </>
  );
}
