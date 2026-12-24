import { GridItem } from '@mondapac/ui';
import type { CardProps } from '../dashboard/kpi-parts.tsx';
import { DiscountCostCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiSectionName } from '../dashboard/kpi-types.ts';

/** What the Marketing page reads of the KPI answer; each new card adds its own section here. */
export const MARKETING_SECTIONS = ['discount-cost'] as const satisfies readonly KpiSectionName[];

/** The cards of Analytics > Marketing: what discounts cost, until the marketing plan adds its own. */
export function MarketingCards(cards: CardProps) {
  return (
    <GridItem span={12}>
      <DiscountCostCard {...cards} />
    </GridItem>
  );
}
