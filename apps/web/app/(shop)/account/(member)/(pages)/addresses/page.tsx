import { AccountAddresses } from '../../../../../../src/account/addresses.tsx';
import { accountMetadata } from '../../../../../../src/seo/metadata.ts';
import { loadDeliveryLocator } from '../../../../../../src/storefront/source.ts';

export const generateMetadata = () => accountMetadata('addresses', '/account/addresses');

export default async function AccountAddressesPage() {
  // The Add form's address search uses the Deliver to modal's lookup; only what it needs is sent.
  const { live, addresses, suburbs } = await loadDeliveryLocator();
  return <AccountAddresses finder={{ live: live === true, addresses, suburbs }} />;
}
