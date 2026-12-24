import { codeToSend } from '../cart/discount-code.ts';
import type { AppliedDiscount, DeliveryMethod, DeliveryWish } from '../storefront/types.ts';

// What a buyer typed or picked at checkout, kept in this tab (sessionStorage) so that a visit to a
// store page from the summary, or a reload, does not lose it: the delivery wish per seller, the
// note to each seller and the discount code. Never the guest's email, an address or anything of
// the card. It goes with the tab. A value that is not as written here is dropped, field by field.

const KEY = 'sf-checkout-draft';
const VERSION = 1;
const METHODS: ReadonlySet<string> = new Set<DeliveryMethod>([
  'pickup',
  'instant',
  'same_day',
  'scheduled',
]);
const NOTE_MAX = 500;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface CheckoutDraft {
  readonly notes: Readonly<Record<string, string>>;
  readonly deliveryWish: Readonly<Record<string, DeliveryWish>>;
  readonly discount: AppliedDiscount | null;
  /** The total the buyer last saw when leaving for a store page; compared after the return. */
  readonly leftWith: { readonly amount: number; readonly currency: string } | null;
}

export const EMPTY_DRAFT: CheckoutDraft = {
  notes: {},
  deliveryWish: {},
  discount: null,
  leftWith: null,
};

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** The draft of a stored text; the empty draft for anything else. */
export function draftOf(text: string | null): CheckoutDraft {
  if (text === null) return EMPTY_DRAFT;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return EMPTY_DRAFT;
  }
  if (!isRecord(value) || value.v !== VERSION) return EMPTY_DRAFT;
  const notes: Record<string, string> = {};
  if (isRecord(value.notes)) {
    for (const [id, note] of Object.entries(value.notes)) {
      if (ID.test(id) && typeof note === 'string' && note.length <= NOTE_MAX) notes[id] = note;
    }
  }
  const deliveryWish: Record<string, DeliveryWish> = {};
  if (isRecord(value.deliveryWish)) {
    for (const [id, wish] of Object.entries(value.deliveryWish)) {
      if (!ID.test(id) || !isRecord(wish) || typeof wish.method !== 'string') continue;
      if (!METHODS.has(wish.method)) continue;
      deliveryWish[id] = {
        method: wish.method as DeliveryMethod,
        ...(typeof wish.day === 'string' && wish.day.length <= 40 ? { day: wish.day } : {}),
        ...(typeof wish.windowStart === 'string' && wish.windowStart.length <= 40
          ? { windowStart: wish.windowStart }
          : {}),
      };
    }
  }
  const d = value.discount;
  const discount =
    isRecord(d) &&
    typeof d.code === 'string' &&
    d.code.length <= 64 &&
    typeof d.percentOff === 'number' &&
    Number.isFinite(d.percentOff)
      ? { code: d.code, percentOff: d.percentOff }
      : null;
  const l = value.leftWith;
  const leftWith =
    isRecord(l) &&
    typeof l.amount === 'number' &&
    Number.isSafeInteger(l.amount) &&
    typeof l.currency === 'string' &&
    /^[A-Z]{3}$/.test(l.currency)
      ? { amount: l.amount, currency: l.currency }
      : null;
  return { notes, deliveryWish, discount, leftWith };
}

const isEmpty = (d: CheckoutDraft) =>
  Object.keys(d.notes).length === 0 &&
  Object.keys(d.deliveryWish).length === 0 &&
  d.discount === null &&
  d.leftWith === null;

export function readDraft(): CheckoutDraft {
  try {
    return draftOf(window.sessionStorage.getItem(KEY));
  } catch {
    // Storage blocked: nothing was kept.
    return EMPTY_DRAFT;
  }
}

/** Keeps the draft for this tab; an empty one removes the entry. */
export function writeDraft(draft: CheckoutDraft): void {
  try {
    // The code without the server's answer (it is asked again), and not one the server refused.
    const code = codeToSend(draft.discount);
    const discount =
      code === null || draft.discount === null
        ? null
        : { code, percentOff: draft.discount.percentOff };
    const kept: CheckoutDraft = { ...draft, discount };
    if (isEmpty(kept)) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, JSON.stringify({ v: VERSION, ...kept }));
  } catch {
    // Storage blocked or full: the page works without the draft.
  }
}
