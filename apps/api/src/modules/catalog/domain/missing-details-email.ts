// The rules of the "Email sellers" mail of the Missing details report (attributes package A4-4). The mail
// itself is missingDetailsMail of application/seller-mails.ts.

/** A seller and a product are asked for at most once in this many days. */
export const MISSING_DETAILS_EMAIL_THROTTLE_DAYS = 7;
/** Products one request may name. */
export const MISSING_DETAILS_EMAIL_MAX_PRODUCTS = 200;
/** Sends tried for one request before it is given up as `failed`. */
export const MISSING_DETAILS_EMAIL_MAX_ATTEMPTS = 3;

/** The link of the mail: the configured page with the "Missing details" filter. */
export function missingDetailsLink(productsPage: string): string {
  const url = new URL(productsPage);
  url.searchParams.set('filter', 'missing-details');
  return url.toString();
}
