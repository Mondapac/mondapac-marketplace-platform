import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('route.not-found');
  return { title: t('title') };
}

/** An address no page of the panel has: Next.js would else answer it outside the panel. */
export default async function MissingPage() {
  await requireSession();
  notFound();
}
