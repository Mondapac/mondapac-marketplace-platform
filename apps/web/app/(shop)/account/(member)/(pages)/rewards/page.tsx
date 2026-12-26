import { RewardsPage } from '../../../../../../src/account/rewards/rewards-page.tsx';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('rewards', '/account/rewards');

export default function AccountRewardsPage() {
  return <RewardsPage />;
}
