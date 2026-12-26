import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('help-delivery');

export default function HelpDeliveryPage() {
  return <InfoRoute page="help-delivery" />;
}
