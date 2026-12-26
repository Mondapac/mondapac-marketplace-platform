import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('privacy');

export default function PrivacyPage() {
  return <InfoRoute page="privacy" />;
}
