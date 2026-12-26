import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('help-returns');

export default function HelpReturnsPage() {
  return <InfoRoute page="help-returns" />;
}
