import { notFound } from 'next/navigation';
import { addressSearchDeps, answerAddress } from '../../../../src/server/address-search.ts';

export const dynamic = 'force-dynamic';

/** The setup's address search (`search`) and the address picked from it (`keep`), from Mapbox. */
export async function POST(request: Request, context: { params: Promise<{ ask: string }> }) {
  const { ask } = await context.params;
  if (ask !== 'search' && ask !== 'keep') notFound();
  return answerAddress(addressSearchDeps(), request, ask);
}
