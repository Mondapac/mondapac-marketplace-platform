import type { AppliedDiscount, DiscountCodeAnswer } from '../storefront/types.ts';

// The discount code the buyer typed, on the real API. The server decides what it is worth; the site
// keeps the code with the server's last answer, sends it with every price it asks for and shows
// the answer. A code the server will not take for this buyer is not sent again: a wrong code counts
// towards the limit of tries once, not on every change of the cart.

/**
 * True for the reference a coupon of the buyer, or a code in their account, is sent by (the server's `use`), which is never
 * shown: the page names the coupon by what it gives.
 */
export const isCouponReference = (code: string | null | undefined): boolean =>
  typeof code === 'string' && /^(?:COUPON|SAVED)-[0-9A-F-]{36}$/i.test(code);

/** Refusals that a change of the cart, or a little time, can turn into a discount. */
const MAY_STILL_WORK: ReadonlySet<string> = new Set([
  'minimum-spend',
  'no-saving',
  'delivery-not-chosen',
  'too-many-attempts',
]);

/** True while the code is worth asking the server about again. */
export const mayStillWork = (answer: DiscountCodeAnswer): boolean =>
  answer.status === 'applied' || MAY_STILL_WORK.has(answer.reason);

/** The code to send with a price request, or null for none. */
export const codeToSend = (discount: AppliedDiscount | null): string | null =>
  discount === null || (discount.answer !== undefined && !mayStillWork(discount.answer))
    ? null
    : discount.code;

/**
 * The code Pay sends: only one the last summary took, since Pay refuses an order whose code gives
 * nothing. Without a summary (`answered` false: it could not be read) the server is left to say.
 */
export const codeForPay = (
  discount: AppliedDiscount | null,
  answered: boolean,
  answer: DiscountCodeAnswer | null,
): string | null => {
  if (!answered) return codeToSend(discount);
  return answer?.status === 'applied' ? (discount?.code ?? null) : null;
};

const sameAnswer = (a: DiscountCodeAnswer | undefined, b: DiscountCodeAnswer): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/** The kept code with the server's answer to `code`; unchanged when it is another code's. */
export const withAnswer = (
  discount: AppliedDiscount | null,
  code: string | null,
  answer: DiscountCodeAnswer | null,
): AppliedDiscount | null =>
  discount === null ||
  discount.code !== code ||
  answer === null ||
  sameAnswer(discount.answer, answer)
    ? discount
    : { ...discount, answer };
