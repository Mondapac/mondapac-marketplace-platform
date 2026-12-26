import { planMetadata, PlanRoute } from '../../../src/plans/plan-route.tsx';

export const generateMetadata = () => planMetadata('club');

export default function ClubRoute() {
  return <PlanRoute page="club" />;
}
