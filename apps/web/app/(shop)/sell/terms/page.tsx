import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('seller-terms');

export default function SellTermsPage() {
  return <InfoRoute page="seller-terms" />;
}
