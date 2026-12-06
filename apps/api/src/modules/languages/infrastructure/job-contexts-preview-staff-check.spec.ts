import { parseId } from '@mondapac/shared-kernel';
import type { AuthenticatedActor, Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { JobCallContexts, type AuthorisationCheck } from '../../../platform/authz';
import { StartLanguagePreview } from '../application/use-cases/start-language-preview.use-case';
import { JobContextsPreviewStaffCheck } from './job-contexts-preview-staff-check';

// Every read of a staff preview asks identity again (ADR-0057 decision 10): the admin session must
// be live and the account must still hold languages.language.view. Any failure is false.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const HOLDER = { accountId: id<'Account'>(0xad), sessionId: id<'Session'>(0x61) };

describe.each(TEST_MARKETS)('JobContextsPreviewStaffCheck in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const request = testCallContext(market, 'anonymous');
  const live = testAuthenticatedActor(market, {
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
    return {
      subject: new JobContextsPreviewStaffCheck(
        contexts,
        authorisation,
        StartLanguagePreview.access,
      ),
      asked,
    };
  }

  it('holds while the session is live and the permission is held', async () => {
    const { subject, asked } = check(live, true);
    expect(await subject.stillHolds(request, HOLDER)).toBe(true);
    expect(asked).toEqual([[live, { kind: 'permissions', allOf: ['languages.language.view'] }]]);
  });

  it('does not hold once the session ended, the permission is gone, or identity fails', async () => {
    expect(await check(null, true).subject.stillHolds(request, HOLDER)).toBe(false);
    expect(await check(live, false).subject.stillHolds(request, HOLDER)).toBe(false);
    expect(await check(live, 'throw').subject.stillHolds(request, HOLDER)).toBe(false);
  });

  it('never resumes from a request that is not anonymous', async () => {
    const signedIn = testCallContext(market, live);
    expect(await check(live, true).subject.stillHolds(signedIn, HOLDER)).toBe(false);
  });
});
