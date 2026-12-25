import { randomInt } from 'node:crypto';
import type { ReferralCodes } from '../application/ports/seller-referral.repository';
import { REFERRAL_CODE_ALPHABET, REFERRAL_CODE_LENGTH } from '../domain/seller-referral';

/** {@link ReferralCodes} from the operating system's random source, each symbol drawn uniformly. */
export class RandomReferralCodes implements ReferralCodes {
  next(): string {
    return Array.from(
      { length: REFERRAL_CODE_LENGTH },
      () => REFERRAL_CODE_ALPHABET[randomInt(REFERRAL_CODE_ALPHABET.length)],
    ).join('');
  }
}
