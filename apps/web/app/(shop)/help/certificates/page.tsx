import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('help-certificates');

export default function HelpCertificatesPage() {
  return <InfoRoute page="help-certificates" />;
}
