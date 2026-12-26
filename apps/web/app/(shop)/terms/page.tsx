import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('terms');

export default function TermsPage() {
  return <InfoRoute page="terms" />;
}
