import 'server-only';
import { REFERRAL_PROGRAM_PATH, SELLER_REFERRAL_PERMISSION } from '../referrals/types.ts';
import { shownPage } from './shown-page.ts';

/**
 * Refer a seller is hidden while there is nothing to see: the Market's switch is off, or the program
 * takes no new shops and this store is in none.
 */
const page = shownPage({
  permission: SELLER_REFERRAL_PERMISSION,
  path: REFERRAL_PROGRAM_PATH,
  shown: (body) => {
    const { shown } = (body ?? {}) as { readonly shown?: unknown };
    return typeof shown === 'boolean' ? shown : undefined;
  },
});

export const withReferralProgram = page.inSession;
export const forgetReferralProgram = page.forget;
