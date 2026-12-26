import { RewardsHistoryPage } from '../../../../../../../src/account/rewards/history-page.tsx';
import { accountMetadata } from '../../../../../../../src/seo/metadata.ts';

export const generateMetadata = () =>
  accountMetadata('rewards-history', '/account/rewards/history');

export default function AccountRewardsHistoryPage() {
  return <RewardsHistoryPage />;
}
