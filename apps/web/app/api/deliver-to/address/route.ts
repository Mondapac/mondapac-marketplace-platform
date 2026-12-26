import { headers } from 'next/headers';
import { answerAddress, placesDeps } from '../../../../src/delivery/places-server.ts';

export const dynamic = 'force-dynamic';

/** The street address nearest to a signed-in buyer's pin at checkout (Mapbox reverse geocoding). */
export async function GET(request: Request) {
  return answerAddress(placesDeps(), await headers(), new URL(request.url));
}
