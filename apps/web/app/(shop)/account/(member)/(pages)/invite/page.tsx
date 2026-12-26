import { InvitePage } from '../../../../../../src/account/invite/invite-page.tsx';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('invite', '/account/invite');

export default function AccountInvitePage() {
  return <InvitePage />;
}
