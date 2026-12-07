import { InfoRoute, infoMetadata } from '../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('help');

export default function HelpPage() {
  return <InfoRoute page="help" />;
}
