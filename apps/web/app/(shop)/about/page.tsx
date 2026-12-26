import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';

export const generateMetadata = () => infoMetadata('about');

export default function AboutPage() {
  return <InfoRoute page="about" />;
}
