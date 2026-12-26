import type { GeoPoint, Place, SavedAddress } from '../storefront/types.ts';

// A delivery address as a buyer is adding it at checkout: found by search, on the map or typed by
// hand, then the recipient's details. The draft lives as long as the checkout page, so closing the
// modal loses nothing.

/** The steps of adding an address. */
export type AddStep = 'find' | 'details' | 'manual';

/** An address found by the search or on the map. */
export interface FoundAddress {
  /** Where the pin stands. */
  readonly point: GeoPoint;
  /** Picked from the suggestions, or found at the pin or the device location. */
  readonly origin: 'search' | 'pin' | 'device';
  /** The address there; null while it is looked up (`busy`) or when there is none (`none`). */
  readonly place: Place | null;
  readonly state: 'busy' | 'ready' | 'none';
}

export interface NewAddress {
  readonly step: AddStep;
  /** What is typed in the search field. */
  readonly query: string;
  readonly found: FoundAddress | null;
  /** The found address's street, as the buyer checked or corrected it. */
  readonly foundStreet: string;
  readonly street: string;
  readonly suburb: string;
  readonly postcode: string;
  /** Typed by the buyer only when the postcode check does not say the region. */
  readonly region: string;
  readonly unit: string;
  readonly name: string;
  readonly phone: string;
  readonly note: string;
  /** The found address could not be prepared for saving, so the buyer types it (`manual`). */
  readonly notKept: boolean;
}

/** The fields an error can stand beside. */
export type AddressField = 'street' | 'suburb' | 'postcode' | 'region' | 'name' | 'phone' | 'note';

/** The recipient's first and last name from the one name field: the last word is the last name. */
export function splitName(full: string): { firstName: string; lastName: string } | null {
  const words = full.trim().split(/\s+/u).filter(Boolean);
  if (words.length < 2) return null;
  return { firstName: words.slice(0, -1).join(' '), lastName: words[words.length - 1]! };
}

/** An empty draft; the account's name is filled in when it has a first and a last name. */
export function emptyAddress(accountName: string): NewAddress {
  return {
    step: 'find',
    query: '',
    found: null,
    foundStreet: '',
    street: '',
    suburb: '',
    postcode: '',
    region: '',
    unit: '',
    name: splitName(accountName) ? accountName.trim() : '',
    phone: '',
    note: '',
    notKept: false,
  };
}

/** The street line with its unit: "3/12 Example Street", "Level 2, 12 Example Street". */
export function withUnit(unit: string, street: string): string {
  const u = unit.trim();
  const s = street.trim();
  if (u === '') return s;
  return /^\d+[a-z]?$/iu.test(u) ? `${u}/${s}` : `${u}, ${s}`;
}

/** Whether the found address's street is the buyer's to check: from the map, or a suburb alone. */
export function streetToCheck(found: FoundAddress): boolean {
  return found.origin !== 'search' || found.place?.street === '';
}

/** The street, suburb and postcode of the step the buyer is on. */
export function placeOf(draft: NewAddress): {
  readonly street: string;
  readonly suburb: string;
  readonly postcode: string;
} {
  return draft.step === 'manual'
    ? {
        street: draft.street.trim(),
        suburb: draft.suburb.trim(),
        postcode: draft.postcode.trim(),
      }
    : {
        street: draft.foundStreet.trim(),
        suburb: draft.found?.place?.suburb ?? '',
        postcode: draft.found?.place?.postcode ?? '',
      };
}

/** The required fields still missing (the name needs a first and a last name). */
export function missingFields(draft: NewAddress): readonly AddressField[] {
  const place = placeOf(draft);
  const missing: AddressField[] = [];
  if (place.street === '') missing.push('street');
  if (place.suburb === '') missing.push('suburb');
  if (place.postcode === '') missing.push('postcode');
  if (splitName(draft.name) === null) missing.push('name');
  if (draft.phone.trim() === '') missing.push('phone');
  return missing;
}

/** The body fields the API names in a refusal, as the form's fields. */
export const FIELD_OF_PATH: Readonly<Record<string, AddressField>> = {
  recipientFirstName: 'name',
  recipientLastName: 'name',
  line1: 'street',
  suburb: 'suburb',
  region: 'region',
  postcode: 'postcode',
  phone: 'phone',
  deliveryNotes: 'note',
};

/** What a new address is saved with. */
export type AddressToSave = Omit<SavedAddress, 'id' | 'isDefault'>;

/** How saving ended; `fields` are the ones the API refused (none: it failed as a whole). */
export type SaveAnswer =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'failed' | 'limit';
      readonly fields: readonly AddressField[];
    };

const same = (a: string, b: string) =>
  a.replace(/\s+/gu, ' ').trim().toLowerCase() === b.replace(/\s+/gu, ' ').trim().toLowerCase();

/**
 * The street and suburb to save for a found address, from the answer that may be stored (`kept`),
 * or null when that answer is missing or is another address: the buyer then types it. A street the
 * buyer corrected is their own text; only its suburb, region and postcode come from the map.
 */
export function storable(
  shown: Place,
  street: string,
  kept: Place | null,
): { readonly street: string; readonly suburb: string; readonly region: string } | null {
  if (kept === null || kept.postcode !== shown.postcode) return null;
  const { suburb, region } = kept;
  if (!same(street, shown.street)) return { street: street.trim(), suburb, region };
  return same(kept.street, shown.street) ? { street: kept.street, suburb, region } : null;
}
