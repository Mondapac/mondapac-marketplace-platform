import 'server-only';
import { serverGet } from './server-fetch.ts';

/** The page waits for this answer: without one it is a form to type in. */
const READ_TIMEOUT_MS = 1_500;

/** For the address step: whether the API can search addresses now (its Mapbox token). */
export async function addressSearchOn(): Promise<boolean> {
  const read = await serverGet<{ readonly on?: unknown } | null>('shipping/seller-address-search', {
    timeoutMs: READ_TIMEOUT_MS,
  });
  return read.kind === 'ok' && read.body?.on === true;
}
