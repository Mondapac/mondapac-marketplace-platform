import type { PlanSection } from '../storefront/types.ts';

type CalculatorPlan = Extract<PlanSection, { kind: 'plan-calculator' }>['plans'][number];

/** How many minor units one unit of a currency has (100 for AUD, 1 for JPY). */
export const minorUnits = (currency: string): number =>
  10 **
  (new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions()
    .maximumFractionDigits ?? 2);

/** The monthly cost of each plan at these sales (minor units); every cheapest one is marked. */
export function planCosts(plans: readonly CalculatorPlan[], sales: number) {
  const costs = plans.map((plan) => ({
    ...plan,
    cost: plan.fee + Math.round((sales * plan.rateBps) / 10_000),
  }));
  const least = Math.min(...costs.map(({ cost }) => cost));
  return costs.map((plan) => ({ ...plan, lowest: plan.cost === least }));
}
