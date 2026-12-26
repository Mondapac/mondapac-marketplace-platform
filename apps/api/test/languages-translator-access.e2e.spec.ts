import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { AccountState } from '../src/modules/identity/domain/account';
import {
  TRANSLATOR_ACCESS,
  type TranslatorAccessReader,
} from '../src/modules/languages/application/ports/translator-access';
import { TRANSLATOR_SCOPE_REPOSITORY } from '../src/modules/languages/application/ports/translator-scope.repository';
import { InMemoryTranslatorScopes } from '../src/modules/languages/application/testing/in-memory-translator-scopes';
import { FULL_ACCESS, NO_ACCESS } from '../src/modules/languages/domain/translator-scope';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { SharedTestApps } from './support/shared-test-app';
import { TEST_MARKETS } from './support/test-config';

// Who translates without a scope of their own, through the real wiring of the module and identity's
// real check of the role: the unit specs answer "manages languages" with a stub.

const START = Temporal.Instant.from('2026-12-26T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const MANAGER = id<'Account'>(0xa001);
const VIEWER = id<'Account'>(0xa002);
const fakes = new IdentityFakes();

describe.each(TEST_MARKETS)('translator access in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const apps = new SharedTestApps();
  const scopes = new InMemoryTranslatorScopes();
  let app: NestExpressApplication;

  beforeEach(async () => {
    fakes.reset();
    scopes.rows.clear();
    ({ app } = await apps.get('translator-access', {
      override: (builder) =>
        fakes.override(builder).overrideProvider(TRANSLATOR_SCOPE_REPOSITORY).useValue(scopes),
    }));
    [
      { account: MANAGER, keys: ['languages.language.manage', 'languages.translation.edit'] },
      { account: VIEWER, keys: ['languages.language.view', 'languages.translation.edit'] },
    ].forEach(({ account, keys }, n) => {
      fakes.seedRole({
        id: id<'Role'>(0xb000 + n),
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: `Role ${n}`,
        permissionKeys: keys,
        version: 1,
        createdAt: START,
      });
      fakes.seedAccount({
        id: account,
        marketId,
        population: 'admin',
        email: { typed: `admin${n}@example.com`, normalized: `admin${n}@example.com` },
        displayName: `Admin ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe000 + n),
        marketId,
        accountId: account,
        roleId: id<'Role'>(0xb000 + n),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    });
  });
  afterAll(() => apps.close());

  const accessOf = (accountId: Id<'Account'>) =>
    app.get<TranslatorAccessReader>(TRANSLATOR_ACCESS).accessOf(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId,
          sessionId: id<'Session'>(0xf001),
          sellerId: null,
        }),
      ),
    );

  it('gives a signed-in admin who manages languages every language and place', async () => {
    expect(await accessOf(MANAGER)).toEqual(FULL_ACCESS);
  });

  it('gives an admin who only sees the languages nothing without a scope', async () => {
    expect(await accessOf(VIEWER)).toEqual(NO_ACCESS);
  });

  it('holds a manager with a scope to that scope', async () => {
    await scopes.put(market, {
      accountId: MANAGER,
      languages: ['fa'],
      surfaces: ['site'],
      version: 1,
      addedAt: START,
      updatedAt: START,
      updatedBy: VIEWER,
    });
    expect((await accessOf(MANAGER)).languages).toEqual(['fa']);
  });
});
