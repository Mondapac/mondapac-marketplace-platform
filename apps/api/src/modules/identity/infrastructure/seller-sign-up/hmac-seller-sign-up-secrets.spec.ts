import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import { HmacEmailCodes } from '../email-code/hmac-email-codes';
import { HmacSellerSignUpSecrets } from './hmac-seller-sign-up-secrets';

const ID = '0199aaaa-0000-7000-8000-000000000001';
const id = ID as Id<'SellerSignUpRequest'>;
const [au, zz] = ['AU', 'ZZ'].map((code) => testMarketContext(code, PLATFORM_TENANT_ID)) as [
  ReturnType<typeof testMarketContext>,
  ReturnType<typeof testMarketContext>,
];

describe('HmacSellerSignUpSecrets', () => {
  const secrets = new HmacSellerSignUpSecrets(new Uint8Array(32).fill(7));

  it('issues a reference and a browser token of 32 random bytes, told apart by prefix', () => {
    const { reference, referenceHash } = secrets.issueReference();
    const { token, tokenHash } = secrets.issueBrowserToken();
    expect(reference).toMatch(/^sr1_[A-Za-z0-9_-]{43}$/);
    expect(token).toMatch(/^sc1_[A-Za-z0-9_-]{43}$/);
    expect(secrets.referenceHashOf(reference)).toEqual(referenceHash);
    expect(secrets.browserTokenHashOf(token)).toEqual(tokenHash);
    expect(secrets.referenceHashOf(token)).toBeNull();
    expect(secrets.browserTokenHashOf(reference)).toBeNull();
    expect(secrets.issueReference().reference).not.toBe(reference);
  });

  it('mints six digits, hashed for one request of one Market', () => {
    const { code, codeHash } = secrets.mint(au, id);
    expect(code).toMatch(/^\d{6}$/);
    expect(secrets.hashOf(au, id, code)).toEqual(codeHash);
    expect(secrets.hashOf(zz, id, code)).not.toEqual(codeHash);
    const other = '0199aaaa-0000-7000-8000-000000000002' as Id<'SellerSignUpRequest'>;
    expect(secrets.hashOf(au, other, code)).not.toEqual(codeHash);
  });

  it('never matches a buyer code or cookie made with the same secret', () => {
    const buyers = new HmacEmailCodes(new Uint8Array(32).fill(7));
    expect(buyers.hashOf(au, ID as Id<'EmailSignInCode'>, '123456')).not.toEqual(
      secrets.hashOf(au, id, '123456'),
    );
    expect(secrets.browserTokenHashOf(buyers.issueBrowserToken().token)).toBeNull();
  });

  it('refuses a secret of another length', () => {
    expect(() => new HmacSellerSignUpSecrets(new Uint8Array(16))).toThrow(TypeError);
  });
});
