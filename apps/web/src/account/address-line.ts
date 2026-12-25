import { isolate } from '../i18n/bidi.ts';
import type { SavedAddress } from '../storefront/types.ts';

/** The recipient's full name, the heading of a saved address. */
export function recipientName(address: SavedAddress): string {
  return `${address.firstName} ${address.lastName}`;
}

/** The address as one line ("12 Example Street, Kedron QLD 4031"). */
export function addressLine(address: SavedAddress): string {
  const street = address.line2 ? `${address.street}, ${address.line2}` : address.street;
  const place = [address.suburb, address.region, address.postcode].filter(Boolean).join(' ');
  return `${street}, ${place}`;
}

/**
 * The recipient and the address as one line. On a right-to-left page each part keeps its own
 * direction, so a Persian name does not turn an English address around.
 */
export function recipientLine(address: SavedAddress, locale: string): string {
  return `${isolate(recipientName(address), locale)}: ${isolate(addressLine(address), locale)}`;
}
