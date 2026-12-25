import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { CountShopReferrals } from '../src/modules/marketing/application/use-cases/count-shop-referrals.use-case';
import { DecideSellerReferral } from '../src/modules/marketing/application/use-cases/decide-seller-referral.use-case';
import { DrawOwnReferralLink } from '../src/modules/marketing/application/use-cases/draw-own-referral-link.use-case';
import { ExportShopReferrals } from '../src/modules/marketing/application/use-cases/export-shop-referrals.use-case';
import { JoinByReferralCode } from '../src/modules/marketing/application/use-cases/join-by-referral-code.use-case';
import { ListShopReferrals } from '../src/modules/marketing/application/use-cases/list-shop-referrals.use-case';
import { OpenReferralCode } from '../src/modules/marketing/application/use-cases/open-referral-code.use-case';
import { PreviewReferralTerms } from '../src/modules/marketing/application/use-cases/preview-referral-terms.use-case';
import { PublishReferralTerms } from '../src/modules/marketing/application/use-cases/publish-referral-terms.use-case';
import { ViewOwnReferralProgram } from '../src/modules/marketing/application/use-cases/view-own-referral-program.use-case';
import { ViewOwnReferralProgress } from '../src/modules/marketing/application/use-cases/view-own-referral-progress.use-case';
import { ViewOwnReferrals } from '../src/modules/marketing/application/use-cases/view-own-referrals.use-case';
import { ViewReferralTerms } from '../src/modules/marketing/application/use-cases/view-referral-terms.use-case';
import { ViewSellerReferral } from '../src/modules/marketing/application/use-cases/view-seller-referral.use-case';
import type { PublishedReferralTerms } from '../src/modules/marketing/domain/seller-referral';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of the shop referral over HTTP (marketing plan PR 3.5): the real guards and
// controllers; the use cases are stubs. They run in test/db/marketing-seller-referrals.db-spec.ts.

const START = Temporal.Instant.from('2026-12-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const SHOP = id<'Seller'>(0x5e01);
const NEW_SHOP = id<'Seller'>(0x5e02);
const REFERRAL = id<'SellerReferral'>(0x4e01);
const ACCOUNTS = { admin: id<'Account'>(0xa001), seller: id<'Account'>(0xa002) };
const CODE = '7K3M9QRSTVWX';
const SELLER = '/marketing/seller';
const ADMIN = '/marketing/admin';
const LIST = `${ADMIN}/seller-referral-list`;
const OPEN = '/marketing/seller-referral-codes/open';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const TERMS: PublishedReferralTerms = {
  id: id<'SellerReferralTerms'>(0x7e01),
  version: 3,
  open: true,
  currency: 'AUD',
  goalMinor: 100000n,
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: 5000n, months: 12 } },
  shop: { rate: { rateBps: 500, months: 3, capMinor: 20000n }, amount: null },
  shopRateStart: 'GOAL',
  publishedAt: START,
  publishedByAccountId: ACCOUNTS.admin,
};
const TERMS_SENT = {
  goalMinor: '100000',
  goalDays: 90,
  yearlyLimit: 10,
  referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
  shop: { rate: { rateBps: 500, months: 3, capMinor: '20000' }, amount: null },
  shopRateStart: 'GOAL',
};
const OFFER = { version: 3, currency: 'AUD', ...TERMS_SENT };
const PUBLISHED = {
  ...OFFER,
  open: true,
  publishedAt: START.toString(),
  publishedByAccountId: ACCOUNTS.admin,
};

const HELD = {
  referral: {
    id: REFERRAL,
    sellerId: NEW_SHOP,
    referringSellerId: SHOP,
    linkId: id(1),
    termsVersion: 3,
    status: 'HELD',
    joinedAt: START,
    approvedAt: START,
    goalEndsAt: START,
    countedMinor: 100001n,
    countedAt: START,
    goalReachedAt: START,
    holdReasons: ['BUSINESS_UNKNOWN'],
    identityHolds: ['BUSINESS_UNKNOWN'],
    rejectReason: null,
    referrerReward: null,
    rewardState: 'NONE',
    givingSince: null,
    earlyRateAt: START,
    decidedAt: null,
    decidedByAccountId: null,
    version: 4,
  },
  terms: TERMS,
};
const HELD_BODY = {
  id: REFERRAL,
  sellerId: NEW_SHOP,
  referringSellerId: SHOP,
  status: 'HELD',
  joinedAt: START.toString(),
  approvedAt: START.toString(),
  goalEndsAt: START.toString(),
  countedMinor: '100001',
  countedAt: START.toString(),
  goalReachedAt: START.toString(),
  holdReasons: ['BUSINESS_UNKNOWN'],
  rejectReason: null,
  referrerRewarded: false,
  rewardState: 'NONE',
  earlyRateAt: START.toString(),
  decidedAt: null,
  decidedByAccountId: null,
  version: 4,
  terms: PUBLISHED,
};

describe.each(TEST_MARKETS)('shop referral over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  const clock = new FixedClock(START);
  const marketId = code as AccountState['marketId'];
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string }[];
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ name, input, actor: context.actor.kind });
      return Promise.resolve(next);
    },
  });
  const USE_CASES = [
    ['terms', ViewReferralTerms],
    ['preview', PreviewReferralTerms],
    ['publish', PublishReferralTerms],
    ['list', ListShopReferrals],
    ['count', CountShopReferrals],
    ['export', ExportShopReferrals],
    ['view', ViewSellerReferral],
    ['decide', DecideSellerReferral],
    ['own', ViewOwnReferrals],
    ['draw', DrawOwnReferralLink],
    ['progress', ViewOwnReferralProgress],
    ['program', ViewOwnReferralProgram],
    ['join', JoinByReferralCode],
    ['open', OpenReferralCode],
  ] as const;

  let sessions: Record<'admin' | 'seller', Record<string, string>>;
  const signIn = (population: 'admin' | 'seller', n: number) => {
    const accountId = ACCOUNTS[population];
    fakes.seedAccount({
      id: accountId,
      marketId,
      population,
      email: {
        typed: `${population}@Example.com`,
        normalized: `${population}@example.com`,
      },
      displayName: population,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    if (population === 'seller') {
      fakes.seedSellerAccess({
        sellerId: SHOP,
        marketId,
        origin: 'self',
        state: 'approved',
        stateChangedAt: START,
        reapplyCount: 0,
        registeredAt: START,
        version: 3,
        createdAt: START,
      });
      fakes.seedMembership({
        id: id<'SellerMembership'>(0xd001),
        marketId,
        accountId,
        sellerId: SHOP,
        state: 'active',
        removedAt: null,
        version: 1,
        createdAt: START,
      });
    }
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(n),
        marketId,
        accountId,
        population,
        sellerId: population === 'seller' ? SHOP : null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  };
  beforeEach(async () => {
    fakes.reset();
    calls = [];
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        USE_CASES.reduce(
          (b, [name, type]) => b.overrideProvider(type as never).useValue(stub(name)),
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock)),
        ),
    }));
    sessions = { admin: signIn('admin', 0xf101), seller: signIn('seller', 0xf102) };
  });
  afterAll(() => apps.close());

  const call = (
    method: 'get' | 'post',
    path: string,
    payload?: object,
    headers = sessions[path.startsWith(ADMIN) ? 'admin' : 'seller'],
  ) => {
    const population = path.startsWith(ADMIN) ? 'admin' : 'seller';
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  it('shows and publishes the terms, with every field by name', async () => {
    const view = { currency: 'AUD', enabled: true, rewardsAllowed: false, maxRateBps: 1000 };
    next = ok({ ...view, versions: [TERMS] });
    const shown = await call('get', `${ADMIN}/seller-referral-terms`);
    expect([shown.status, shown.body]).toEqual([200, { ...view, versions: [PUBLISHED] }]);
    expect(shown.headers['cache-control']).toBe('no-store');
    next = ok(TERMS);
    const terms = { ...TERMS_SENT, open: true };
    const sent = await call('post', `${ADMIN}/seller-referral-terms`, {
      expectedVersion: 2,
      ...terms,
    });
    expect([sent.status, sent.body]).toEqual([201, PUBLISHED]);
    expect(calls.at(-1)).toEqual({
      name: 'publish',
      input: { expectedVersion: 2, terms },
      actor: 'authenticated',
    });
    const actionKey = 'marketing.seller-referral-terms.publish';
    next = err({ code: 'second-factor.required', actionKey });
    const refused = await call('post', `${ADMIN}/seller-referral-terms`, { expectedVersion: 2 });
    expect([refused.status, refused.body]).toEqual([
      403,
      { statusCode: 403, code: 'second-factor.required', details: { actionKey } },
    ]);
  });

  it('shows one referral to an admin and passes the decision on', async () => {
    next = ok(HELD);
    const one = `${ADMIN}/seller-referrals/${REFERRAL}`;
    const decision = { expectedVersion: 4, decision: 'reject', reason: 'FRAUD' };
    for (const answered of [
      await call('get', one),
      await call('post', `${one}/decision`, decision),
    ]) {
      expect([answered.status, answered.body]).toEqual([200, HELD_BODY]);
      expect(answered.headers['cache-control']).toBe('no-store');
    }
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['view', { referralId: REFERRAL }],
      ['decide', { referralId: REFERRAL, ...decision }],
    ]);
  });

  it('answers the list with the names of the shops, the counts and the file', async () => {
    const page = { page: 1, pageSize: 25, paging: 'pages', hasNext: false, searchCapped: false };
    const names = { shopName: 'Zaytoun', referringShopName: null };
    next = ok({ ...page, view: 'review', total: 1, items: [{ ...HELD, ...names }] });
    const listed = await call('get', `${LIST}?view=review&sort=reached`);
    expect([listed.status, listed.body]).toEqual([
      200,
      { ...page, view: 'review', total: 1, items: [{ ...HELD_BODY, ...names }] },
    ]);
    const counts = { counts: { all: 1, review: 1 }, searchCapped: true };
    next = ok(counts);
    const counted = await call('get', `${LIST}/counts?shop=${SHOP}`);
    expect([counted.status, counted.body]).toEqual([200, counts]);
    next = ok({
      filename: 'shop-referrals-2026-12-25.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: (async function* () {
        yield await Promise.resolve(Buffer.from('Referral ID\r\n'));
      })(),
    });
    const file = await call('get', `${LIST}/export?format=csv`);
    expect([file.status, file.text]).toEqual([200, 'Referral ID\r\n']);
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="shop-referrals-2026-12-25.csv"',
    );
    for (const answered of [listed, counted, file]) {
      expect(answered.headers['cache-control']).toBe('no-store');
    }
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['list', { query: { view: 'review', sort: 'reached' } }],
      ['count', { query: { shop: SHOP } }],
      ['export', { query: { format: 'csv' } }],
    ]);
    next = err({ code: 'batch.too-large', max: 10000, total: 10001 });
    expect((await call('get', `${LIST}/export`)).status).toBe(413);
  });

  it('answers the cost check, and says that free delivery is not in it', async () => {
    next = ok({
      currency: 'AUD',
      lines: [{ part: 'SHOP_RATE', mostMinor: null }],
      totalMinor: null,
      leftMinor: -30n,
      findings: ['NO_LIMIT'],
    });
    const terms = { ...TERMS_SENT, open: true };
    const checked = await call('post', `${ADMIN}/seller-referral-terms/preview`, terms);
    expect([checked.status, checked.body]).toEqual([
      200,
      {
        currency: 'AUD',
        lines: [{ part: 'SHOP_RATE', mostMinor: null }],
        totalMinor: null,
        leftMinor: '-30',
        findings: ['NO_LIMIT'],
        leftOut: ['FREE_DELIVERY'],
      },
    ]);
    expect(checked.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ name: 'preview', input: { terms }, actor: 'authenticated' }]);
  });

  it('tells the inviting shop how its referrals go, and nothing of the other shop', async () => {
    const referral = {
      number: 1,
      progress: 'on-the-way',
      joinedAt: START,
      goalEndsAt: null,
      rewarded: true,
    };
    const reward = {
      kind: 'AMOUNT',
      rateBps: null,
      currency: 'AUD',
    };
    const sentReward = {
      ...reward,
      capMinor: '7500',
      usedMinor: '3140',
      startsAt: START.toString(),
      endsAt: START.toString(),
    };
    next = ok({
      terms: TERMS,
      link: {
        id: id(1),
        sellerId: SHOP,
        code: CODE,
        createdByAccountId: ACCOUNTS.seller,
        createdAt: START,
      },
      // A field the use case would add one day does not reach the answer.
      referrals: [
        {
          ...referral,
          sellerId: NEW_SHOP,
          countedMinor: 5n,
          rewards: [
            {
              ...reward,
              capMinor: 7500n,
              usedMinor: 3140n,
              startsAt: START,
              endsAt: START,
              sourceId: REFERRAL,
            },
          ],
        },
        { ...referral, number: 2, rewards: null },
      ],
      total: 2,
    });
    const body = {
      terms: OFFER,
      code: CODE,
      referrals: [
        { ...referral, joinedAt: START.toString(), rewards: [sentReward] },
        { ...referral, number: 2, joinedAt: START.toString(), rewards: null },
      ],
      total: 2,
    };
    const shown = await call('get', `${SELLER}/referrals`);
    const drawn = await call('post', `${SELLER}/referrals/link`);
    for (const answered of [shown, drawn]) {
      expect([answered.status, answered.body]).toEqual([200, body]);
      expect(answered.headers['cache-control']).toBe('no-store');
    }
    next = ok({ terms: null, link: null, referrals: [], total: 0 });
    expect((await call('get', `${SELLER}/referrals`)).body).toEqual({
      terms: null,
      code: null,
      referrals: [],
      total: 0,
    });
    next = err({ code: 'marketing.referrals-closed' });
    expect((await call('post', `${SELLER}/referrals/link`)).status).toBe(409);

    next = ok({ shown: true, total: 9 });
    const program = await call('get', `${SELLER}/referral-program`);
    expect([program.status, program.body]).toEqual([200, { shown: true }]);
    expect(program.headers['cache-control']).toBe('no-store');
  });

  it('lets the new shop join and follow its own referral', async () => {
    next = ok(null);
    expect((await call('get', `${SELLER}/referral`)).body).toEqual({ referral: null });
    next = ok({
      progress: 'waiting',
      joinedAt: START,
      goalEndsAt: null,
      countedMinor: 0n,
      countedAt: null,
      rewards: [],
      terms: TERMS,
    });
    const body = {
      progress: 'waiting',
      joinedAt: START.toString(),
      goalEndsAt: null,
      countedMinor: '0',
      countedAt: null,
      rewards: [],
      terms: OFFER,
    };
    expect((await call('get', `${SELLER}/referral`)).body).toEqual({ referral: body });
    const joined = await call('post', `${SELLER}/referral`, { code: CODE, termsVersion: 3 });
    expect([joined.status, joined.body]).toEqual([200, body]);
    expect(calls.at(-1)).toMatchObject({ name: 'join', input: { code: CODE, termsVersion: 3 } });
    for (const [refused, status] of [
      ['marketing.referral-code-not-found', 404],
      ['marketing.referral-not-eligible', 409],
      ['marketing.changed', 409],
    ] as const) {
      next = err({ code: refused });
      const answered = await call('post', `${SELLER}/referral`, { code: CODE, termsVersion: 3 });
      expect([answered.status, answered.body]).toEqual([
        status,
        { statusCode: status, code: refused },
      ]);
    }
  });

  it('opens a code for anyone, reads no session and sets no cookie', async () => {
    next = ok({ store: { slug: 'al-noor', name: 'Al Noor' }, terms: TERMS });
    for (const headers of [{}, sessions.seller]) {
      const answered = await call('post', OPEN, { code: CODE }, headers);
      expect([answered.status, answered.body]).toEqual([
        200,
        { store: { slug: 'al-noor', name: 'Al Noor' }, terms: OFFER },
      ]);
      expect(answered.headers['cache-control']).toBe('no-store');
      expect(answered.headers['set-cookie']).toBeUndefined();
    }
    expect(calls).toEqual([
      { name: 'open', input: { code: CODE }, actor: 'anonymous' },
      { name: 'open', input: { code: CODE }, actor: 'anonymous' },
    ]);
    expect((await call('post', OPEN, { code: CODE, visitor: 'x' })).status).toBe(400);
    next = err({ code: 'marketing.referral-code-not-found' });
    expect((await call('post', OPEN, { code: CODE })).status).toBe(404);
  });

  it('refuses a change without the CSRF token and a stray field', async () => {
    next = ok(null);
    for (const path of [
      `${ADMIN}/seller-referral-terms`,
      `${ADMIN}/seller-referral-terms/preview`,
      `${ADMIN}/seller-referrals/${REFERRAL}/decision`,
      `${SELLER}/referral`,
      `${SELLER}/referrals/link`,
    ]) {
      const { cookie } = sessions[path.startsWith(ADMIN) ? 'admin' : 'seller'];
      expect((await call('post', path, {}, { cookie: cookie! })).status).toBe(403);
      if (path.endsWith('/link')) continue;
      expect((await call('post', path, { sellerId: SHOP })).body).toMatchObject({
        details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
  });
});
