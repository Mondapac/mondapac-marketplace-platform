// The browser side of the setup's address search: the panel's own routes (src/server/address-search.ts)
// and how a found address goes into the Market's address fields.
import { sameText } from './kept.ts';
import type { FormDescriptors } from './types.ts';

type AddressFormat = FormDescriptors['address'];

/** A street address the search found. */
export interface FoundAddress {
  /** "12 Example Street". */
  readonly street: string;
  readonly suburb: string;
  /** As written in an address ("QLD"). */
  readonly region: string;
  readonly postcode: string;
}

/** How long the browser waits for an answer: a stalled connection must not hold the page. */
export const ANSWER_TIMEOUT_MS = 10_000;

/** What a browser calls each address field. */
export const AUTOCOMPLETE: Readonly<Record<string, string>> = {
  line1: 'address-line1',
  line2: 'address-line2',
  suburb: 'address-level2',
  state: 'address-level1',
  postcode: 'postal-code',
};

/** Fewest characters worth a search, and how long typing must pause: each search is paid for. */
export const MIN_SEARCH = 3;
export const SEARCH_PAUSE_MS = 300;

export const placeLine = ({ suburb, region, postcode }: FoundAddress): string =>
  [suburb, region, postcode].filter((part) => part !== '').join(' ');

/** "12 Example Street, Underwood QLD 4119". */
export const foundLine = (found: FoundAddress): string => `${found.street}, ${placeLine(found)}`;

const keyFor = (format: AddressFormat, token: string): string | undefined =>
  format.fields.find((field) => AUTOCOMPLETE[field.key] === token)?.key;

/** Whether a found address has a field for its street, suburb and postcode in this Market's format. */
export const canFill = (format: AddressFormat): boolean =>
  keyFor(format, 'address-line1') !== undefined &&
  keyFor(format, 'address-level2') !== undefined &&
  format.fields.some((field) => field.key === format.postcodeField);

/**
 * The fields with a found address in them. The unit line keeps what the seller typed, and a region
 * that is not one of the Market's is left for the seller to choose.
 */
export function filled(
  format: AddressFormat,
  values: Readonly<Record<string, string>>,
  found: FoundAddress,
): Record<string, string> {
  const next = { ...values, [format.postcodeField]: found.postcode };
  const street = keyFor(format, 'address-line1');
  const suburb = keyFor(format, 'address-level2');
  if (street !== undefined) next[street] = found.street;
  if (suburb !== undefined) next[suburb] = found.suburb;
  if (format.regionField !== null) {
    next[format.regionField] = format.regions.includes(found.region) ? found.region : '';
  }
  return next;
}

/** The unit line: the one field a found address says nothing about. */
export const unitKey = (format: AddressFormat): string | undefined =>
  keyFor(format, 'address-line2');

export type LookupProblem = 'throttled' | 'failed';
type Answer<T> =
  { readonly ok: true; readonly body: T } | { readonly ok: false; readonly problem: LookupProblem };

// Not `callApi`: these routes are the panel's own, not paths of the API that the relay lets through.
async function ask<T>(route: 'search' | 'keep', q: string): Promise<Answer<T>> {
  try {
    const response = await fetch(`/api/address-search/${route}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify({ q }),
      credentials: 'same-origin',
      cache: 'no-store',
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
    if (response.ok) return { ok: true, body: (await response.json()) as T };
    return { ok: false, problem: response.status === 429 ? 'throttled' : 'failed' };
  } catch {
    return { ok: false, problem: 'failed' };
  }
}

/** The street addresses that match what was typed, each once. */
export async function searchAddresses(typed: string): Promise<Answer<readonly FoundAddress[]>> {
  const answer = await ask<{ readonly places: readonly FoundAddress[] }>('search', typed);
  if (!answer.ok) return answer;
  const lines = new Map(answer.body.places.map((place) => [foundLine(place), place]));
  return { ok: true, body: [...lines.values()] };
}

/**
 * The picked address, asked again in the form we may keep. Null when the answer is about another
 * street or postcode: the seller then types it.
 */
export async function keepAddress(picked: FoundAddress): Promise<FoundAddress | null> {
  const answer = await ask<{ readonly place: FoundAddress | null }>('keep', foundLine(picked));
  const place = answer.ok ? answer.body.place : null;
  return place !== null &&
    sameText(place.street, picked.street) &&
    sameText(place.postcode, picked.postcode)
    ? place
    : null;
}
