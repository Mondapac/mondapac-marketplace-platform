import { planMetadata, PlanRoute } from '../../../../src/plans/plan-route.tsx';

export const generateMetadata = () => planMetadata('sell-plans');

export default function SellPlansRoute() {
  return <PlanRoute page="sell-plans" />;
}
