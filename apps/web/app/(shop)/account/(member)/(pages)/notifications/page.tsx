import { AccountNotices } from '../../../../../../src/account/notices.tsx';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('notifications', '/account/notifications');

export default function AccountNotificationsPage() {
  return <AccountNotices />;
}
