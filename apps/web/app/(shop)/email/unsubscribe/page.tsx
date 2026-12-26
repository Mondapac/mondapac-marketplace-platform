import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { checkUnsubscribeLink } from '../../../../src/email/unsubscribe-source.ts';
import { Unsubscribe } from '../../../../src/email/unsubscribe.tsx';
import { pageMetadata, seoDescription } from '../../../../src/seo/metadata.ts';

// The page a marketing mail's unsubscribe link opens (`notifications.unsubscribePage` of the
// Market, `?token=`). Never indexed, and the address, which holds the token, goes to no other site:
// `same-origin`, not `no-referrer`, because with the latter a browser sends the form's POST with
// `Origin: null` when JavaScript is off, and the server action would refuse it.

export const dynamic = 'force-dynamic';

interface Props {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const [t, description] = await Promise.all([
    getTranslations('unsubscribe'),
    seoDescription('home'),
  ]);
  const base = await pageMetadata({
    name: t('title'),
    description,
    path: '/email/unsubscribe',
    noindex: true,
  });
  return { ...base, referrer: 'same-origin' };
}

export default async function UnsubscribePage({ searchParams }: Props) {
  const { token } = await searchParams;
  const link = await checkUnsubscribeLink(token);
  return <Unsubscribe token={typeof token === 'string' ? token : ''} link={link} />;
}
