import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('seller-guidelines');

export default function SellGuidelinesPage() {
  return <InfoRoute page="seller-guidelines" />;
}
