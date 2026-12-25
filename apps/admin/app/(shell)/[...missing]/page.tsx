import { notFound } from 'next/navigation';
import { requireSession } from '../../../src/server/session.ts';

/** An address no page of the panel has: Next.js would else answer it outside the panel. */
export default async function MissingPage() {
  await requireSession();
  notFound();
}
