import { normalizeReferralCode } from '../domain/seller-referral';
import { RandomReferralCodes } from './random-referral-codes';

it('draws codes of the domain’s form, never twice the same in a small sample', () => {
  const codes = Array.from({ length: 200 }, () => new RandomReferralCodes().next());
  for (const code of codes) expect(normalizeReferralCode(code)).toBe(code);
  expect(new Set(codes).size).toBe(200);
});
