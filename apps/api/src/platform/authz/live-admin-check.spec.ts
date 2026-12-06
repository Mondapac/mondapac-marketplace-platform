import { parseId } from '@mondapac/shared-kernel';
import type { AuthenticatedActor, CallContext, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../test/support/test-config';
import type { AccessDeclaration } from './access-rule';
import type { AuthorisationCheck } from './authorisation-check';
import { JobCallContexts } from './job-identity';
import { IdentityLiveAdminCheck } from './live-admin-check';

// An anonymous request that rides on an admin's start (a staff preview, ADR-0057 decision 10) holds
// only while the admin session is live and the account still holds the rule. Any failure is false.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const RULE = {
  name: 'languages.start-language-preview',
  rule: { kind: 'permissions', allOf: ['languages.language.view'] },
} as unknown as AccessDeclaration;
const HOLDER = { accountId: id<'Account'>(0xad), sessionId: id<'Session'>(0x61) };

describe.each(TEST_MARKETS)('IdentityLiveAdminCheck in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const request = testCallContext(market, 'anonymous');
  const admin = testAuthenticatedActor(market, {
    population: 'admin',
    accountId: HOLDER.accountId,
    sessionId: HOLDER.sessionId,
    sellerId: null,
  });

  function check(actor: AuthenticatedActor | null, allowed: boolean | 'throw') {
    const asked: unknown[] = [];
    const contexts = new JobCallContexts({
      resumeAdmin: () => Promise.resolve(null),
      resumeSeller: () => Promise.resolve(null),
      resumeLiveAdmin: () => Promise.resolve(actor),
    });
    const authorisation: AuthorisationCheck = {
      check: (context, declaration) => {
        asked.push([context.actor, declaration.rule]);
        if (allowed === 'throw') return Promise.reject(new Error('down'));
        return Promise.resolve(
          allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
        );
      },
    };
    const live = new IdentityLiveAdminCheck(contexts, authorisation);
    return {
      subject: {
        stillHolds: (request: CallContext, holder: typeof HOLDER) =>
          live.holds(request, holder, RULE),
      },
      asked,
    };
  }

  it('holds while the session is live and the permission is held', async () => {
    const { subject, asked } = check(admin, true);
    expect(await subject.stillHolds(request, HOLDER)).toBe(true);
    expect(asked).toEqual([[admin, { kind: 'permissions', allOf: ['languages.language.view'] }]]);
  });

  it('does not hold once the session ended, the permission is gone, or identity fails', async () => {
    expect(await check(null, true).subject.stillHolds(request, HOLDER)).toBe(false);
    expect(await check(admin, false).subject.stillHolds(request, HOLDER)).toBe(false);
    expect(await check(admin, 'throw').subject.stillHolds(request, HOLDER)).toBe(false);
  });

  it('never resumes from a request that is not anonymous', async () => {
    const signedIn = testCallContext(market, admin);
    expect(await check(admin, true).subject.stillHolds(signedIn, HOLDER)).toBe(false);
  });
});
