import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';

// What the shop stores in a browser, as an admin published it (Content › Pages, legal page
// `cookies`). The choice itself is made on /cookies; the link to it is built in, so an edit of the
// text cannot lose it.

export const generateMetadata = () => infoMetadata('cookies');

export default function CookiePolicyPage() {
  return <InfoRoute page="cookies" bottom={<ChangeChoice />} />;
}

async function ChangeChoice() {
  const t = await getTranslations('cookies');
  return (
    <p>
      {t.rich('change', {
        settings: (chunks: ReactNode) => <Link href="/cookies">{chunks}</Link>,
      })}
    </p>
  );
}
