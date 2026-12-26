import { StoreCredit } from '../../../../../../src/account/credit.tsx';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';

export const generateMetadata = () => accountMetadata('credit', '/account/credit');

export default function AccountCreditPage() {
  return <StoreCredit />;
}
