import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('help-contact');

export default function HelpContactPage() {
  return <InfoRoute page="help-contact" />;
}
