import type { SellerSignUpSetup } from './types.ts';

/** What the sell page shows while the storefront is not connected to the API (sample data). */
export const SAMPLE_SELLER_SIGN_UP: SellerSignUpSetup = {
  open: true,
  passwordMinLength: 15,
  passwordMaxLength: 128,
  serviceArea: 'Greater Brisbane',
  businessIdentifier: 'abn',
  postcodeInput: 'numeric',
  sellerSignInUrl: 'https://seller.au.mondapac.test/sign-in',
};
