import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { cashbackBody, promotionBody } from '../../seller/src/customers/perk-bodies';
import { CreateOwnPromotion } from '../src/modules/promotions/application/use-cases/create-own-promotion.use-case';
import { CreatePromotion } from '../src/modules/promotions/application/use-cases/create-promotion.use-case';
import { DecidePromotionReview } from '../src/modules/promotions/application/use-cases/decide-promotion-review.use-case';
import { EditOwnPromotion } from '../src/modules/promotions/application/use-cases/edit-own-promotion.use-case';
import { EditPromotion } from '../src/modules/promotions/application/use-cases/edit-promotion.use-case';
import { ListSellerCampaigns } from '../src/modules/promotions/application/use-cases/list-seller-campaigns.use-case';
import { PreviewSellerPayout } from '../src/modules/promotions/application/use-cases/preview-seller-payout.use-case';
import { ViewFreeDeliverySettings } from '../src/modules/promotions/application/use-cases/view-free-delivery-settings.use-case';
import { ListOwnPromotions } from '../src/modules/promotions/application/use-cases/list-own-promotions.use-case';
import { CountReviewQueue } from '../src/modules/promotions/application/use-cases/count-review-queue.use-case';
import { ExportReviewQueue } from '../src/modules/promotions/application/use-cases/export-review-queue.use-case';
import { ListReviewQueue } from '../src/modules/promotions/application/use-cases/list-review-queue.use-case';
import { ViewPromotionReview } from '../src/modules/promotions/application/use-cases/view-promotion-review.use-case';
import { ListOwnPromotionPage } from '../src/modules/promotions/application/use-cases/list-own-promotion-page.use-case';
import { CountOwnPromotions } from '../src/modules/promotions/application/use-cases/count-own-promotions.use-case';
import { ExportOwnPromotions } from '../src/modules/promotions/application/use-cases/export-own-promotions.use-case';
import { ViewOwnPromotion } from '../src/modules/promotions/application/use-cases/view-own-promotion.use-case';
import { ViewOwnPromotionFormOptions } from '../src/modules/promotions/application/use-cases/view-own-promotion-form-options.use-case';
import { PreviewOwnPromotion } from '../src/modules/promotions/application/use-cases/preview-own-promotion.use-case';
import { CountPromotionReviews } from '../src/modules/promotions/application/use-cases/count-promotion-reviews.use-case';
import { ViewCampaignMembers } from '../src/modules/promotions/application/use-cases/view-campaign-members.use-case';
import { ViewPromotionActivity } from '../src/modules/promotions/application/use-cases/view-promotion-activity.use-case';
import { ListPromotionReviews } from '../src/modules/promotions/application/use-cases/list-promotion-reviews.use-case';
import { ListPromotionsFull } from '../src/modules/promotions/application/use-cases/list-promotions-full.use-case';
import { ListAdminPromotions } from '../src/modules/promotions/application/use-cases/list-admin-promotions.use-case';
import { CountAdminPromotions } from '../src/modules/promotions/application/use-cases/count-admin-promotions.use-case';
import { ExportAdminPromotions } from '../src/modules/promotions/application/use-cases/export-admin-promotions.use-case';
import { ListPromotions } from '../src/modules/promotions/application/use-cases/list-promotions.use-case';
import { PauseOwnPromotion } from '../src/modules/promotions/application/use-cases/pause-own-promotion.use-case';
import { ApplyReferralCode } from '../src/modules/promotions/application/use-cases/apply-referral-code.use-case';
import { ListPromotionCredits } from '../src/modules/promotions/application/use-cases/list-promotion-credits.use-case';
import { ListCustomerPromotionUsages } from '../src/modules/promotions/application/use-cases/list-customer-promotion-usages.use-case';
import { CompareReferralAgain } from '../src/modules/promotions/application/use-cases/compare-referral-again.use-case';
import { CountReferrals } from '../src/modules/promotions/application/use-cases/count-referrals.use-case';
import { ExportReferrals } from '../src/modules/promotions/application/use-cases/export-referrals.use-case';
import { ChangeOwnAmounts } from '../src/modules/promotions/application/use-cases/change-own-amounts.use-case';
import { CountOwnAmounts } from '../src/modules/promotions/application/use-cases/count-own-amounts.use-case';
import { ExportOwnAmounts } from '../src/modules/promotions/application/use-cases/export-own-amounts.use-case';
import { ListOwnAmounts } from '../src/modules/promotions/application/use-cases/list-own-amounts.use-case';
import { ListReferralVersions } from '../src/modules/promotions/application/use-cases/list-referral-versions.use-case';
import { ListReferrals } from '../src/modules/promotions/application/use-cases/list-referrals.use-case';
import { PreviewReferralProgram } from '../src/modules/promotions/application/use-cases/preview-referral-program.use-case';
import { PublishReferralProgram } from '../src/modules/promotions/application/use-cases/publish-referral-program.use-case';
import { RefuseReferral } from '../src/modules/promotions/application/use-cases/refuse-referral.use-case';
import { ReopenReferral } from '../src/modules/promotions/application/use-cases/reopen-referral.use-case';
import { ReleaseReferral } from '../src/modules/promotions/application/use-cases/release-referral.use-case';
import { TurnOffReferralProgram } from '../src/modules/promotions/application/use-cases/turn-off-referral-program.use-case';
import { ViewReferralOptions } from '../src/modules/promotions/application/use-cases/view-referral-options.use-case';
import { ViewReferralProgram } from '../src/modules/promotions/application/use-cases/view-referral-program.use-case';
import { ListAdminCoupons } from '../src/modules/promotions/application/use-cases/list-admin-coupons.use-case';
import { CountAdminCoupons } from '../src/modules/promotions/application/use-cases/count-admin-coupons.use-case';
import { ExportAdminCoupons } from '../src/modules/promotions/application/use-cases/export-admin-coupons.use-case';
import { ViewCouponOptions } from '../src/modules/promotions/application/use-cases/view-coupon-options.use-case';
import { ViewApologyCouponOptions } from '../src/modules/promotions/application/use-cases/view-apology-coupon-options.use-case';
import { GiveApologyCoupon } from '../src/modules/promotions/application/use-cases/give-apology-coupon.use-case';
import { ListPendingApologyCoupons } from '../src/modules/promotions/application/use-cases/list-pending-apology-coupons.use-case';
import { ApproveApologyCoupon } from '../src/modules/promotions/application/use-cases/approve-apology-coupon.use-case';
import { DeclineApologyCoupon } from '../src/modules/promotions/application/use-cases/decline-apology-coupon.use-case';
import { CancelCoupon } from '../src/modules/promotions/application/use-cases/cancel-coupon.use-case';
import { ApprovePromotion } from '../src/modules/promotions/application/use-cases/approve-promotion.use-case';
import { DeclinePromotion } from '../src/modules/promotions/application/use-cases/decline-promotion.use-case';
import { ApproveGiftCoupon } from '../src/modules/promotions/application/use-cases/approve-gift-coupon.use-case';
import { DeclineGiftCoupon } from '../src/modules/promotions/application/use-cases/decline-gift-coupon.use-case';
import { ListPendingGiftCoupons } from '../src/modules/promotions/application/use-cases/list-pending-gift-coupons.use-case';
import { GrantCoupon } from '../src/modules/promotions/application/use-cases/grant-coupon.use-case';
import { ListCustomerCoupons } from '../src/modules/promotions/application/use-cases/list-customer-coupons.use-case';
import { SaveCode } from '../src/modules/promotions/application/use-cases/save-code.use-case';
import { ListMyCoupons } from '../src/modules/promotions/application/use-cases/list-my-coupons.use-case';
import { ViewRewardHistory } from '../src/modules/promotions/application/use-cases/view-reward-history.use-case';
import { ViewReceivedInvite } from '../src/modules/promotions/application/use-cases/view-received-invite.use-case';
import { ViewReferralOffer } from '../src/modules/promotions/application/use-cases/view-referral-offer.use-case';
import { ViewMyReferral } from '../src/modules/promotions/application/use-cases/view-my-referral.use-case';
import { ViewMyUpcomingCashback } from '../src/modules/promotions/application/use-cases/view-my-upcoming-cashback.use-case';
import { GenerateBatchCodes } from '../src/modules/promotions/application/use-cases/generate-batch-codes.use-case';
import { ViewBatchCodeSummary } from '../src/modules/promotions/application/use-cases/view-batch-code-summary.use-case';
import { PausePromotion } from '../src/modules/promotions/application/use-cases/pause-promotion.use-case';
import { PreviewQuote } from '../src/modules/promotions/application/use-cases/preview-quote.use-case';
import { ResumeOwnPromotion } from '../src/modules/promotions/application/use-cases/resume-own-promotion.use-case';
import { ResumePromotion } from '../src/modules/promotions/application/use-cases/resume-promotion.use-case';
import { SetCoFundingOptIn } from '../src/modules/promotions/application/use-cases/set-co-funding-opt-in.use-case';
import { SetFirstOrderSettings } from '../src/modules/promotions/application/use-cases/set-first-order-settings.use-case';
import { SetFreeDeliverySettings } from '../src/modules/promotions/application/use-cases/set-free-delivery-settings.use-case';
import { SetPromotionBudget } from '../src/modules/promotions/application/use-cases/set-promotion-budget.use-case';
import { SetPromotionsStatus } from '../src/modules/promotions/application/use-cases/set-promotions-status.use-case';
import { ViewFirstOrderSettings } from '../src/modules/promotions/application/use-cases/view-first-order-settings.use-case';
import { ViewPromotion } from '../src/modules/promotions/application/use-cases/view-promotion.use-case';
import { ViewPromotionFormOptions } from '../src/modules/promotions/application/use-cases/view-promotion-form-options.use-case';
import { ViewPromotionsSettings } from '../src/modules/promotions/application/use-cases/view-promotions-settings.use-case';
import { PROMOTIONS_STATUS } from '../src/modules/promotions/presentation/http-answers';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The promotions routes over HTTP: the real guards and controllers; the use cases are stubs, so
// this proves the session, the population of each route, CSRF, the closed body and query, the
// status of each refusal, the answer shape and `no-store`. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-25T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER_ACCOUNT = id<'Account'>(0xa201);
const SELLER = id<'Seller'>(0x5e1);
const PROMOTION = id<'Promotion'>(0xe001);
const itemsOf = (response: { body: unknown }) => (response.body as { items: object[] }).items;
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the promotions routes to its exact status', () => {
  expect(PROMOTIONS_STATUS).toEqual({
    'validation.failed': 400,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'promotions.disabled': 404,
    'promotions.not-found': 404,
    'promotions.code-taken': 409,
    'promotions.own-account': 409,
    'promotions.apology-decided': 409,
    'promotions.free-delivery-changed': 409,
    'promotions.gift-coupon-decided': 409,
    'promotions.approver-is-requester': 409,
    'promotions.approver-not-settled': 409,
    'promotions.requester-not-settled': 409,
    'promotions.raise-needs-approval': 409,
    'promotions.invalid-state': 409,
    'promotions.not-editable': 409,
    'promotions.tax-ruling-pending': 409,
    'promotions.too-many-active': 409,
    'promotions.referral-changed': 409,
    'promotions.referral-decided': 409,
    'promotions.referral-not-reopenable': 409,
    'promotions.referral-not-eligible': 409,
    'promotions.referral-program-changed': 409,
    'batch.too-large': 413,
    'request.throttled': 429,
    'access.unavailable': 503,
    'promotions.unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('promotions over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  let actors: string[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string; population?: string } }, input: unknown) => {
      calls.push({ name, input });
      actors.push(
        context.actor.kind === 'authenticated' ? context.actor.population! : context.actor.kind,
      );
      return Promise.resolve(next);
    },
  });

  const USE_CASES = [
    ['view-settings', ViewPromotionsSettings],
    ['set-status', SetPromotionsStatus],
    ['list-usage', ListPromotions],
    ['list-full', ListPromotionsFull],
    ['admin-list', ListAdminPromotions],
    ['admin-counts', CountAdminPromotions],
    ['admin-export', ExportAdminPromotions],
    ['view', ViewPromotion],
    ['create', CreatePromotion],
    ['edit', EditPromotion],
    ['pause', PausePromotion],
    ['resume', ResumePromotion],
    ['budget', SetPromotionBudget],
    ['generate-codes', GenerateBatchCodes],
    ['code-summary', ViewBatchCodeSummary],
    ['list-reviews', ListPromotionReviews],
    ['count-reviews', CountPromotionReviews],
    ['review-list', ListReviewQueue],
    ['review-counts', CountReviewQueue],
    ['review-export', ExportReviewQueue],
    ['view-review', ViewPromotionReview],
    ['campaign-members', ViewCampaignMembers],
    ['activity', ViewPromotionActivity],
    ['decide-review', DecidePromotionReview],
    ['view-first-order', ViewFirstOrderSettings],
    ['set-first-order', SetFirstOrderSettings],
    ['view-free-delivery', ViewFreeDeliverySettings],
    ['set-free-delivery', SetFreeDeliverySettings],
    ['own-amounts', ListOwnAmounts],
    ['own-amount-counts', CountOwnAmounts],
    ['own-amount-export', ExportOwnAmounts],
    ['own-amount-bulk', ChangeOwnAmounts],
    ['preview', PreviewQuote],
    ['form-options', ViewPromotionFormOptions],
    ['create-own', CreateOwnPromotion],
    ['edit-own', EditOwnPromotion],
    ['pause-own', PauseOwnPromotion],
    ['resume-own', ResumeOwnPromotion],
    ['list-own', ListOwnPromotions],
    ['own-list', ListOwnPromotionPage],
    ['own-counts', CountOwnPromotions],
    ['own-export', ExportOwnPromotions],
    ['own-view', ViewOwnPromotion],
    ['own-options', ViewOwnPromotionFormOptions],
    ['own-preview', PreviewOwnPromotion],
    ['opt-in', SetCoFundingOptIn],
    ['list-campaigns', ListSellerCampaigns],
    ['preview-payout', PreviewSellerPayout],
    ['credits', ListPromotionCredits],
    ['customer-usages', ListCustomerPromotionUsages],
    ['my-referral', ViewMyReferral],
    ['received-invite', ViewReceivedInvite],
    ['referral-offer', ViewReferralOffer],
    ['upcoming-cashback', ViewMyUpcomingCashback],
    ['apply-referral', ApplyReferralCode],
    ['grant-coupon', GrantCoupon],
    ['cancel-coupon', CancelCoupon],
    ['customer-coupons', ListCustomerCoupons],
    ['my-coupons', ListMyCoupons],
    ['save-code', SaveCode],
    ['reward-history', ViewRewardHistory],
    ['coupon-list', ListAdminCoupons],
    ['coupon-counts', CountAdminCoupons],
    ['coupon-export', ExportAdminCoupons],
    ['coupon-options', ViewCouponOptions],
    ['apology-options', ViewApologyCouponOptions],
    ['give-apology', GiveApologyCoupon],
    ['pending-apologies', ListPendingApologyCoupons],
    ['approve-apology', ApproveApologyCoupon],
    ['decline-apology', DeclineApologyCoupon],
    ['pending-gifts', ListPendingGiftCoupons],
    ['approve-promotion', ApprovePromotion],
    ['decline-promotion', DeclinePromotion],
    ['approve-gift', ApproveGiftCoupon],
    ['decline-gift', DeclineGiftCoupon],
    ['referral-program', ViewReferralProgram],
    ['referral-versions', ListReferralVersions],
    ['referral-options', ViewReferralOptions],
    ['referral-preview', PreviewReferralProgram],
    ['referral-publish', PublishReferralProgram],
    ['referral-turn-off', TurnOffReferralProgram],
    ['referral-list', ListReferrals],
    ['referral-counts', CountReferrals],
    ['referral-export', ExportReferrals],
    ['referral-check', CompareReferralAgain],
    ['referral-release', ReleaseReferral],
    ['referral-refuse', RefuseReferral],
    ['referral-reopen', ReopenReferral],
  ] as const;

  async function boot() {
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
    for (const [accountId, population, label] of [
      [CUSTOMER, 'customer', 'shopper'],
      [ADMIN, 'admin', 'admin'],
      [SELLER_ACCOUNT, 'seller', 'seller'],
    ] as const) {
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: label,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
    seedSeller();
  }
  function seedSeller() {
    fakes.seedSellerAccess({
      sellerId: SELLER,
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
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: SELLER_ACCOUNT,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }
  function sessionOf(population: 'customer' | 'admin' | 'seller', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId:
          population === 'customer' ? CUSTOMER : population === 'admin' ? ADMIN : SELLER_ACCOUNT,
        population,
        sellerId: population === 'seller' ? SELLER : null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const admin = () => sessionOf('admin', 2);
  const seller = () => sessionOf('seller', 3);
  const customer = () => sessionOf('customer', 1);

  const call = (
    population: 'admin' | 'seller',
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };

  const PROMOTION_VIEW = {
    id: PROMOTION,
    type: 'CART_DISCOUNT',
    status: 'ACTIVE',
    name: 'Platform cart',
    funding: 'PLATFORM',
    ownerSellerId: null,
    combinable: true,
    code: null,
    startsAt: START,
    endsAt: null,
    testMode: true,
    reward: { kind: 'PERCENT', bps: 500 },
    currency: 'AUD',
    minSpendMinor: null,
    maxTotalUses: null,
    maxUsesPerCustomer: null,
    hours: null,
    productIds: [],
    categoryIds: [],
    brandIds: [],
    collectionIds: [],
    sellerIds: [],
    zones: [],
    tiers: [],
    buyQty: null,
    getQty: null,
    giftProductId: null,
    groupQty: null,
    bundleItems: [],
    maxRepeatsPerOrder: null,
    flash: null,
    segment: null,
    refereeRewardMinor: null,
    createdAt: START,
    updatedAt: START,
    platformSplitBps: null,
    specialCampaign: false,
    priorApproved: false,
    pausedBy: null,
    capMinor: null,
    maxPerOrderMinor: null,
    budgetMinor: 100000n,
    usage: { usesCount: 3, spentMinor: 900n, sellerShareMinor: 0n, platformShareMinor: 900n },
  };
  const OWN_VIEW = {
    ...PROMOTION_VIEW,
    ownerSellerId: SELLER,
    funding: 'SELLER',
    type: 'SELLER_SALE',
    usesCount: 3,
    spentMinor: 900n,
  };
  const BODY = {
    type: 'CART_DISCOUNT',
    name: 'Platform cart',
    funding: 'PLATFORM',
    startsAt: START.toString(),
    reward: { kind: 'PERCENT', bps: 500 },
    budgetMinor: '100000',
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actors = [];
    next = ok({ status: 'active', updatedAt: START });
  });
  afterAll(() => apps.close());

  it('lets an admin read and set the switch, and refuses a stray field, no CSRF and a non-JSON body', async () => {
    await boot();
    const session = admin();
    const read = await call('admin', 'get', '/promotions/admin/settings', session);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({ status: 'active', updatedAt: START.toString() });
    expect(
      (await call('admin', 'put', '/promotions/admin/settings', session, { status: 'active' }))
        .status,
    ).toBe(200);
    expect(calls).toEqual([
      { name: 'view-settings', input: {} },
      { name: 'set-status', input: { status: 'active' } },
    ]);
    expect(
      (
        await call(
          'admin',
          'put',
          '/promotions/admin/settings',
          { cookie: session.cookie },
          { status: 'active' },
        )
      ).status,
    ).toBe(403);
    const extra = await call('admin', 'put', '/promotions/admin/settings', session, {
      status: 'active',
      enabled: true,
    });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'enabled', code: 'unknown-field' }] },
    });
    const text = await http()
      .put('/promotions/admin/settings')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    next = err({ code: 'access.denied' });
    expect(
      (await call('admin', 'put', '/promotions/admin/settings', session, { status: 'off' })).status,
    ).toBe(403);
  });

  it('reads only the session of the route population: any other cookie reaches the use case as anonymous', async () => {
    await boot();
    for (const session of [seller(), customer()]) {
      await call('admin', 'get', '/promotions/admin/settings', session);
    }
    await call('seller', 'get', '/promotions/seller/promotions', admin());
    expect(actors).toEqual(['anonymous', 'anonymous', 'anonymous']);
    await call('admin', 'get', '/promotions/admin/settings', admin());
    await call('seller', 'get', '/promotions/seller/promotions', seller());
    expect(actors.slice(3)).toEqual(['admin', 'seller']);
  });

  const COUNTS = {
    ALL: 1,
    ACTIVE: 1,
    SCHEDULED: 0,
    PAUSED: 0,
    NEEDS_REVIEW: 0,
    ENDED: 0,
    PENDING_APPROVAL: 0,
    REJECTED: 0,
    BUDGET_USED_UP: 0,
  };

  it('lists promotions for a Viewer with usage only and for a manager with the cost, checking the query', async () => {
    await boot();
    const session = admin();
    next = ok({
      items: [{ ...PROMOTION_VIEW, usesCount: 3, displayStatus: 'ACTIVE' }],
      total: 41,
      page: 2,
      limit: 5,
      counts: COUNTS,
    });
    const usage = await call(
      'admin',
      'get',
      '/promotions/admin/promotions?q=cart&type=CART_CODE,FREE_SHIPPING&owner=SELLER&funding=PLATFORM&view=ACTIVE&sort=NAME&order=asc&page=2&limit=5',
      session,
    );
    expect(usage.status).toBe(200);
    expect(usage.headers['cache-control']).toBe('no-store');
    expect(itemsOf(usage)[0]).toMatchObject({
      id: PROMOTION,
      usesCount: 3,
      name: 'Platform cart',
      displayStatus: 'ACTIVE',
    });
    expect(usage.body).toMatchObject({ total: 41, page: 2, limit: 5, counts: { ALL: 1 } });
    expect(itemsOf(usage)[0]).not.toHaveProperty('budgetMinor');
    expect(calls.at(-1)).toEqual({
      name: 'list-usage',
      input: {
        text: 'cart',
        type: 'CART_CODE,FREE_SHIPPING',
        owner: 'SELLER',
        funding: 'PLATFORM',
        status: undefined,
        view: 'ACTIVE',
        sort: 'NAME',
        order: 'asc',
        page: '2',
        limit: '5',
      },
    });

    next = ok({
      items: [{ ...PROMOTION_VIEW, displayStatus: 'BUDGET_USED_UP' }],
      total: 1,
      page: 1,
      limit: 25,
      counts: COUNTS,
    });
    const full = await call('admin', 'get', '/promotions/admin/promotions/costs', session);
    expect(full.status).toBe(200);
    expect(itemsOf(full)[0]).toMatchObject({
      budgetMinor: '100000',
      usage: { spentMinor: '900', platformShareMinor: '900' },
      reward: { kind: 'PERCENT', bps: 500, amountMinor: null },
      displayStatus: 'BUDGET_USED_UP',
    });
    const stray = await call('admin', 'get', '/promotions/admin/promotions?color=red', session);
    expect(stray.status).toBe(400);
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'color', code: 'unknown-field' }] },
    });
  });

  it('answers the super list, its counts and its file, and maps their refusals', async () => {
    await boot();
    const session = admin();
    const row = {
      id: PROMOTION,
      name: 'Platform cart',
      code: 'EID10',
      type: 'CART_CODE',
      status: 'ACTIVE',
      pausedBy: null,
      testMode: true,
      seller: null,
      startsAt: START,
      endsAt: null,
      usesCount: 3,
      createdAt: START,
      money: {
        funding: 'PLATFORM',
        currency: 'AUD',
        budgetMinor: 100_000n,
        spentMinor: 84_000n,
        budgetUse: { percent: 84, level: 'warning' },
      },
    };
    next = ok({
      view: 'active',
      items: [row, { ...row, money: null }],
      total: 2,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
    });
    const list = await call('admin', 'get', '/promotions/admin/list?view=active&page=1', session);
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(calls.at(-1)).toEqual({
      name: 'admin-list',
      input: { query: { view: 'active', page: '1' } },
    });
    expect(list.body).toMatchObject({ view: 'active', total: 2, paging: 'pages' });
    expect(itemsOf(list)).toEqual([
      {
        ...row,
        startsAt: START.toString(),
        createdAt: START.toString(),
        money: {
          funding: 'PLATFORM',
          currency: 'AUD',
          budgetMinor: '100000',
          spentMinor: '84000',
          budgetUse: { percent: 84, level: 'warning' },
        },
      },
      { ...row, startsAt: START.toString(), createdAt: START.toString(), money: null },
    ]);

    next = ok({ counts: { all: 2 }, budgetWarnings: 1, testMode: true });
    const counts = await call('admin', 'get', '/promotions/admin/list/counts', session);
    expect(counts.body).toEqual({ counts: { all: 2 }, budgetWarnings: 1, testMode: true });

    next = ok({
      filename: 'promotions-2026-10-25.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: (async function* () {
        yield await Promise.resolve('Promotion ID\r\n');
      })(),
    });
    const file = await call('admin', 'get', '/promotions/admin/list/export?format=csv', session);
    expect(file.status).toBe(200);
    expect(file.text).toBe('Promotion ID\r\n');
    expect(file.headers).toMatchObject({
      'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="promotions-2026-10-25.csv"',
      'x-content-type-options': 'nosniff',
    });

    next = err({ code: 'batch.too-large', max: 10_000, total: 12_000 });
    const large = await call('admin', 'get', '/promotions/admin/list/export', session);
    expect(large.status).toBe(413);
    expect(large.body).toMatchObject({
      code: 'batch.too-large',
      details: { max: 10_000, total: 12_000 },
    });
    next = err({ code: 'access.denied' });
    expect((await call('admin', 'get', '/promotions/admin/list', session)).status).toBe(403);
    next = err({ code: 'promotions.disabled' });
    expect((await call('admin', 'get', '/promotions/admin/list/counts', session)).status).toBe(404);
  });

  it('reads the activity, the sellers of a campaign and the open review count of the queue', async () => {
    await boot();
    const session = admin();
    next = ok({
      items: [
        {
          id: id<'Promotion'>(0xe201),
          at: START,
          kind: 'budget-changed',
          byDisplayName: 'Dana',
          byKind: 'member',
          changes: [
            {
              field: 'budget',
              before: { amount: '100000', currency: 'AUD' },
              after: { amount: '150000', currency: 'AUD' },
            },
          ],
        },
      ],
      next: null,
    });
    const activity = await call(
      'admin',
      'get',
      `/promotions/admin/promotions/${PROMOTION}/activity?limit=10`,
      session,
    );
    expect(activity.status).toBe(200);
    expect(activity.headers['cache-control']).toBe('no-store');
    expect(itemsOf(activity)[0]).toMatchObject({
      kind: 'budget-changed',
      byDisplayName: 'Dana',
      changes: [{ field: 'budget', after: { amount: '150000' } }],
    });
    expect(calls.at(-1)).toEqual({
      name: 'activity',
      input: { promotionId: PROMOTION, after: undefined, limit: '10' },
    });
    expect(
      (
        await call(
          'admin',
          'get',
          `/promotions/admin/promotions/${PROMOTION}/activity?sort=x`,
          session,
        )
      ).status,
    ).toBe(400);

    next = ok({
      promotionId: PROMOTION,
      platformSplitBps: 4000,
      liveCount: 1,
      members: [{ promotionId: PROMOTION, sellerId: SELLER, optedInAt: START, withdrawnAt: null }],
    });
    const members = await call(
      'admin',
      'get',
      `/promotions/admin/promotions/${PROMOTION}/sellers`,
      session,
    );
    expect(members.status).toBe(200);
    expect(members.body).toMatchObject({
      platformSplitBps: 4000,
      liveCount: 1,
      members: [{ sellerId: SELLER, withdrawnAt: null }],
    });
    next = err({ code: 'promotions.invalid-state' });
    expect(
      (await call('admin', 'get', `/promotions/admin/promotions/${PROMOTION}/sellers`, session))
        .status,
    ).toBe(409);

    next = ok({ open: 4 });
    const count = await call('admin', 'get', '/promotions/admin/reviews/count', session);
    expect(count.status).toBe(200);
    expect(count.body).toEqual({ open: 4 });
  });

  it('creates, edits, pauses, resumes and sets the budget of a promotion, passing the id and the body', async () => {
    await boot();
    const session = admin();
    next = ok(PROMOTION_VIEW);
    const created = await call('admin', 'post', '/promotions/admin/promotions', session, BODY);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ id: PROMOTION, budgetMinor: '100000' });
    expect(
      (await call('admin', 'patch', `/promotions/admin/promotions/${PROMOTION}`, session, BODY))
        .status,
    ).toBe(200);
    expect(
      (await call('admin', 'post', `/promotions/admin/promotions/${PROMOTION}/pause`, session))
        .status,
    ).toBe(200);
    expect(
      (await call('admin', 'post', `/promotions/admin/promotions/${PROMOTION}/resume`, session))
        .status,
    ).toBe(200);
    expect(
      (
        await call('admin', 'put', `/promotions/admin/promotions/${PROMOTION}/budget`, session, {
          budgetMinor: '150000',
        })
      ).status,
    ).toBe(200);
    expect(calls).toEqual([
      { name: 'create', input: BODY },
      { name: 'edit', input: { ...BODY, promotionId: PROMOTION } },
      { name: 'pause', input: { promotionId: PROMOTION } },
      { name: 'resume', input: { promotionId: PROMOTION } },
      { name: 'budget', input: { promotionId: PROMOTION, budgetMinor: '150000' } },
    ]);
    const stray = await call('admin', 'post', '/promotions/admin/promotions', session, {
      ...BODY,
      status: 'ACTIVE',
    });
    expect(stray.status).toBe(400);
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'status', code: 'unknown-field' }] },
    });
  });

  it('passes the phase 2 fields through to the use case and refuses any other', async () => {
    await boot();
    const tiered = {
      type: 'TIERED_CART',
      name: 'Spend more',
      funding: 'PLATFORM',
      startsAt: START.toString(),
      budgetMinor: '100000',
      tiers: [
        { thresholdMinor: '5000', reward: { kind: 'FIXED', amountMinor: '500' } },
        { thresholdMinor: '10000', reward: { kind: 'FIXED', amountMinor: '1500' } },
      ],
    };
    const flash = {
      type: 'FLASH_SALE',
      name: 'Tonight',
      funding: 'SELLER',
      reward: { kind: 'PERCENT', bps: 3000 },
      productIds: [id<'Product'>(0x1001)],
      flash: {
        unitLimit: 50,
        timeZone: 'Australia/Brisbane',
        startsLocal: '2026-11-01T18:00',
        endsLocal: '2026-11-01T21:00',
      },
    };
    const others = {
      buyQty: 2,
      getQty: 1,
      groupQty: 3,
      groupPriceMinor: '1000',
      maxRepeatsPerOrder: 2,
      bundleItems: [{ productId: id<'Product'>(0x1001), quantity: 1 }],
      hours: { weekdays: [2], from: '18:00', until: '21:00' },
    };
    next = ok(PROMOTION_VIEW);
    const admin1 = admin();
    expect(
      (await call('admin', 'post', '/promotions/admin/promotions', admin1, tiered)).status,
    ).toBe(201);
    next = ok(OWN_VIEW);
    const seller1 = seller();
    expect(
      (await call('seller', 'post', '/promotions/seller/promotions', seller1, flash)).status,
    ).toBe(201);
    expect(
      (
        await call('seller', 'post', '/promotions/seller/promotions', seller1, {
          ...flash,
          ...others,
        })
      ).status,
    ).toBe(201);
    expect(calls.map((c) => c.input)).toEqual([tiered, flash, { ...flash, ...others }]);
    const groups = {
      categoryIds: [id<'Category'>(0x2001)],
      brandIds: [id<'Brand'>(0x2002)],
      collectionIds: [id<'StorefrontShowcase'>(0x2003)],
    };
    next = ok({ ...PROMOTION_VIEW, ...groups });
    const aimed = await call('admin', 'post', '/promotions/admin/promotions', admin1, {
      ...tiered,
      ...groups,
    });
    expect(aimed.status).toBe(201);
    expect(aimed.body).toMatchObject(groups);
    expect(calls.at(-1)?.input).toEqual({ ...tiered, ...groups });
    const stray = await call('admin', 'post', '/promotions/admin/promotions', admin1, {
      ...tiered,
      tierBonus: 1,
    });
    expect(stray.status).toBe(400);
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'tierBonus', code: 'unknown-field' }] },
    });
  });

  it('answers the phase 2 terms of a promotion in its body', async () => {
    await boot();
    next = ok({
      ...PROMOTION_VIEW,
      type: 'TIERED_CART',
      tiers: [{ thresholdMinor: 5000n, reward: { kind: 'FIXED', amount: 500n } }],
      flash: { unitLimit: 5, timeZone: 'Australia/Brisbane' },
      bundleItems: [{ productId: id<'Product'>(0x1001), quantity: 2 }],
      buyQty: 2,
      getQty: 1,
      groupQty: 3,
      maxRepeatsPerOrder: 4,
      displayStatus: 'SCHEDULED',
      openApproval: {
        id: id<'PromotionApproval'>(0xa11),
        worthMinor: 2001n,
        limitMinor: 2000n,
        togetherMinor: 2002n,
        togetherLimitMinor: 20000n,
        raisedBudgetMinor: 5000n,
        requestedAt: START,
        requestedByLabel: 'Ann',
        isOwnRequest: true,
      },
      seller: { id: SELLER, storeName: 'Shop one' },
      hours: {
        weekdays: [2, 5],
        fromMinute: 1080,
        untilMinute: 1440,
        timeZone: 'Australia/Brisbane',
      },
    });
    const read = await call('admin', 'get', `/promotions/admin/promotions/${PROMOTION}`, admin());
    expect(read.body).toMatchObject({
      displayStatus: 'SCHEDULED',
      openApproval: {
        id: id<'PromotionApproval'>(0xa11),
        worthMinor: '2001',
        limitMinor: '2000',
        togetherMinor: '2002',
        togetherLimitMinor: '20000',
        raisedBudgetMinor: '5000',
        requestedByLabel: 'Ann',
        isOwnRequest: true,
      },
      seller: { id: SELLER, storeName: 'Shop one' },
      tiers: [{ thresholdMinor: '5000', reward: { kind: 'FIXED', bps: null, amountMinor: '500' } }],
      flash: { unitLimit: 5, timeZone: 'Australia/Brisbane' },
      bundleItems: [{ productId: id<'Product'>(0x1001), quantity: 2 }],
      buyQty: 2,
      getQty: 1,
      groupQty: 3,
      maxRepeatsPerOrder: 4,
      hours: { weekdays: [2, 5], from: '18:00', until: '00:00', timeZone: 'Australia/Brisbane' },
    });
  });

  describe('single-use batch codes', () => {
    const URL = `/promotions/admin/promotions/${PROMOTION}/batch-codes`;
    const BATCH = id<'PromotionBatch'>(0xb001);

    it('returns the generated codes once, as a CSV that is never cached', async () => {
      await boot();
      next = ok({
        promotionId: PROMOTION,
        batchId: BATCH,
        codes: ['AAAA2222BBBB', 'CCCC3333DDDD'],
      });
      const response = await call('admin', 'post', URL, admin(), { count: 2 });
      expect(response.status).toBe(201);
      expect(response.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-disposition']).toBe(
        `attachment; filename="promotion-${PROMOTION}-codes-${BATCH}.csv"`,
      );
      expect(response.text).toBe('code\r\nAAAA2222BBBB\r\nCCCC3333DDDD\r\n');
      expect(calls).toEqual([
        { name: 'generate-codes', input: { promotionId: PROMOTION, count: 2 } },
      ]);
      await call('admin', 'post', URL, admin(), { count: 2, maxUses: 5, maxUsesPerAccount: 2 });
      expect(calls[1]).toEqual({
        name: 'generate-codes',
        input: { promotionId: PROMOTION, count: 2, maxUses: 5, maxUsesPerAccount: 2 },
      });
    });

    it('needs an admin session with CSRF, a JSON body of the count and the limits only, and passes the use case’s refusals on', async () => {
      await boot();
      const session = admin();
      expect(
        (await call('admin', 'post', URL, { cookie: session.cookie }, { count: 2 })).status,
      ).toBe(403);
      const stray = await call('admin', 'post', URL, session, { count: 2, prefix: 'X' });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'prefix', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(URL)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      for (const [error, status, details] of [
        [
          { code: 'second-factor.required', actionKey: 'promotions.platform-funding.approve' },
          403,
          { actionKey: 'promotions.platform-funding.approve' },
        ],
        [
          { code: 'validation.failed', fields: [{ path: 'count', code: 'too-many' }] },
          400,
          { fields: [{ path: 'count', code: 'too-many' }] },
        ],
        [{ code: 'promotions.not-found' }, 404, undefined],
        [{ code: 'promotions.disabled' }, 404, undefined],
        [{ code: 'promotions.invalid-state' }, 409, undefined],
        [{ code: 'promotions.unavailable' }, 503, undefined],
        [{ code: 'access.denied' }, 403, undefined],
      ] as const) {
        next = err(error);
        const refused = await call('admin', 'post', URL, session, { count: 2 });
        expect(refused.status).toBe(status);
        expect(refused.headers['content-type']).not.toContain('text/csv');
        if (details !== undefined) expect(refused.body).toMatchObject({ details });
      }
    });

    it('reads the counts of a promotion’s codes, never a code', async () => {
      await boot();
      const summary = {
        promotionId: PROMOTION,
        total: 10,
        used: 2,
        uses: 7,
        maxUses: 50,
        maxPerPromotion: 1000,
      };
      next = ok(summary);
      const response = await call('admin', 'get', URL, admin());
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(summary);
      expect(calls).toEqual([{ name: 'code-summary', input: { promotionId: PROMOTION } }]);
    });
  });

  it('answers a missing fresh code as 403 with the action key, and the other refusals with their status', async () => {
    await boot();
    const session = admin();
    next = err({
      code: 'second-factor.required',
      actionKey: 'promotions.platform-funding.approve',
    });
    const stepUp = await call('admin', 'post', '/promotions/admin/promotions', session, BODY);
    expect(stepUp.status).toBe(403);
    expect(stepUp.body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'promotions.platform-funding.approve' },
    });
    for (const [failure, status] of [
      [{ code: 'promotions.disabled' }, 404],
      [{ code: 'promotions.code-taken' }, 409],
      [{ code: 'promotions.not-editable' }, 409],
      [{ code: 'promotions.unavailable' }, 503],
      [{ code: 'validation.failed', fields: [{ path: 'budgetMinor', code: 'required' }] }, 400],
    ] as const) {
      next = err(failure);
      const answer = await call('admin', 'post', '/promotions/admin/promotions', session, BODY);
      expect(answer.status).toBe(status);
      expect((answer.body as { code: string }).code).toBe(failure.code);
    }
    next = err({ code: 'something.new' });
    expect(
      (await call('admin', 'post', '/promotions/admin/promotions', session, BODY)).status,
    ).toBe(500);
  });

  it('reads and decides the review queue, and reads and sets the first-order and shipping settings', async () => {
    await boot();
    const session = admin();
    const review = {
      id: id<'PromotionReview'>(0xe101),
      promotionId: PROMOTION,
      sellerId: SELLER,
      reason: 'NEW_SELLER',
      status: 'OPEN',
      openedAt: START,
      decidedAt: null,
      rejection: null,
    };
    next = ok([{ review, promotion: PROMOTION_VIEW }]);
    const queue = await call('admin', 'get', '/promotions/admin/reviews', session);
    expect(queue.status).toBe(200);
    expect((itemsOf(queue)[0] as { review: unknown }).review).toMatchObject({
      reason: 'NEW_SELLER',
      decidedAt: null,
    });
    next = ok({
      review: { ...review, status: 'APPROVED', decidedAt: START },
      promotion: PROMOTION_VIEW,
    });
    const decided = await call('admin', 'put', `/promotions/admin/reviews/${review.id}`, session, {
      decision: 'APPROVE',
      promotionVersion: START.toString(),
    });
    expect(decided.status).toBe(200);
    expect(calls.at(-1)).toEqual({
      name: 'decide-review',
      input: { reviewId: review.id, decision: 'APPROVE', promotionVersion: START.toString() },
    });
    const rejection = { reason: 'OTHER', note: 'Sold elsewhere for less.' };
    next = ok({
      review: { ...review, status: 'REJECTED', decidedAt: START, rejection },
      promotion: PROMOTION_VIEW,
    });
    const reject = {
      decision: 'REJECT',
      promotionVersion: START.toString(),
      rejectionReason: rejection.reason,
      rejectionNote: rejection.note,
    };
    const path = `/promotions/admin/reviews/${review.id}`;
    const rejected = await call('admin', 'put', path, session, reject);
    expect(rejected.body).toMatchObject({ review: { status: 'REJECTED', rejection } });
    expect(calls.at(-1)).toEqual({
      name: 'decide-review',
      input: { reviewId: review.id, ...reject },
    });
    expect((await call('admin', 'put', path, session, { ...reject, why: 'x' })).status).toBe(400);

    // The super list, its counts and its file are routes of their own, not an id.
    const row = {
      review,
      promotion: PROMOTION_VIEW,
      displayStatus: 'PENDING_APPROVAL',
      seller: { id: review.sellerId, storeName: 'Shop one' },
    };
    next = ok({
      view: 'open',
      items: [row],
      sellers: [row.seller],
      total: 1,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
    });
    const list = await call('admin', 'get', '/promotions/admin/reviews/list?view=open', session);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(calls.at(-1)).toEqual({ name: 'review-list', input: { query: { view: 'open' } } });
    expect(list.body).toMatchObject({
      total: 1,
      sellers: [row.seller],
      items: [{ displayStatus: 'PENDING_APPROVAL', seller: row.seller, review: { id: review.id } }],
    });
    next = ok({ counts: { open: 1, approved: 0, rejected: 0, all: 1 } });
    const counted = await call('admin', 'get', '/promotions/admin/reviews/list/counts', session);
    expect(counted.body).toEqual({ counts: { open: 1, approved: 0, rejected: 0, all: 1 } });
    next = err({ code: 'batch.too-large', max: 10_000, total: 12_000 });
    const large = await call('admin', 'get', '/promotions/admin/reviews/list/export', session);
    expect(large.status).toBe(413);
    expect(calls.at(-1)?.name).toBe('review-export');

    next = ok({
      ...row,
      products: [{ id: review.promotionId, name: 'Rice' }],
      history: {
        approved: 2,
        rejected: 1,
        latest: [
          {
            promotionId: review.promotionId,
            name: 'Old sale',
            status: 'REJECTED',
            openedAt: START,
            rejectionReason: 'MISLEADING',
          },
        ],
      },
      sellerActiveSince: START,
    });
    const one = await call('admin', 'get', path, session);
    expect(calls.at(-1)).toEqual({ name: 'view-review', input: { reviewId: review.id } });
    expect(one.body).toMatchObject({
      products: [{ name: 'Rice' }],
      history: { approved: 2, rejected: 1, latest: [{ openedAt: START.toString() }] },
      sellerActiveSince: START.toString(),
    });
    next = err({ code: 'promotions.not-found' });
    expect((await call('admin', 'get', path, session)).status).toBe(404);

    next = ok({
      settings: {
        enabled: true,
        kind: 'FIXED',
        percentBps: null,
        amountMinor: 800n,
        capMinor: null,
        minSpendMinor: 3000n,
        monthlyBudgetMinor: 100000n,
      },
      source: 'stored',
      currency: 'AUD',
    });
    const first = await call('admin', 'get', '/promotions/admin/first-order', session);
    expect(first.body).toMatchObject({
      source: 'stored',
      settings: { amountMinor: '800', minSpendMinor: '3000' },
    });
    const firstBody = {
      enabled: true,
      kind: 'FIXED',
      amountMinor: '800',
      minSpendMinor: '3000',
      monthlyBudgetMinor: '100000',
    };
    expect(
      (await call('admin', 'put', '/promotions/admin/first-order', session, firstBody)).status,
    ).toBe(200);
    expect(calls.at(-1)).toEqual({ name: 'set-first-order', input: firstBody });

    next = ok({
      currency: 'AUD',
      version: 3,
      enabled: true,
      waitingFor: 'tax-ruling',
      mode: 'WHOLE_CART',
      defaultMinor: 9900n,
      sellerDefaultMinor: 5000n,
      zones: [{ id: 'x', zoneCode: 'remote', thresholdMinor: 12000n }],
      sellers: [],
      areas: [{ code: 'remote', names: { en: 'Remote' }, region: 'QLD', deliveryEnabled: false }],
    });
    const answer = {
      currency: 'AUD',
      version: 3,
      enabled: true,
      waitingFor: 'tax-ruling',
      mode: 'WHOLE_CART',
      defaultMinor: '9900',
      sellerDefaultMinor: '5000',
      zones: [{ zoneCode: 'remote', thresholdMinor: '12000' }],
      sellers: [],
      areas: [{ code: 'remote', names: { en: 'Remote' }, region: 'QLD', deliveryEnabled: false }],
    };
    const route = '/promotions/admin/free-delivery';
    expect((await call('admin', 'get', route, session)).body).toEqual(answer);
    const change = {
      expectedVersion: 2,
      enabled: true,
      zones: [{ zoneCode: 'remote', thresholdMinor: '12000' }],
    };
    expect((await call('admin', 'put', route, session, change)).body).toEqual(answer);
    expect(calls.at(-1)).toEqual({ name: 'set-free-delivery', input: change });
    // The tax ruling is no field of this route.
    const before = calls.length;
    const refused = await call('admin', 'put', route, session, {
      ...change,
      taxConfirmed: true,
    });
    expect(refused.status).toBe(400);
    expect(calls).toHaveLength(before);
  });

  it('answers the areas and the sellers with their free-delivery amount, and changes many', async () => {
    await boot();
    const session = admin();
    const base = '/promotions/admin/free-delivery';
    const row = { id: 'metro', name: 'Metro', region: 'QLD', delivers: true, known: true };
    next = ok({
      items: [{ ...row, ownMinor: 100n, amountMinor: 100n }],
      page: 1,
      pageSize: 25,
      paging: 'pages',
      total: 1,
      hasNext: false,
      view: 'own',
      settings: {
        enabled: false,
        mode: 'WHOLE_CART',
        waitingFor: 'tax-ruling',
        currency: 'AUD',
        defaultMinor: 9900n,
        version: 3,
      },
      regions: ['QLD'],
    });
    const page = await call('admin', 'get', `${base}/areas?view=own&region=QLD`, session);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toMatchObject({
      items: [{ ...row, ownMinor: '100', amountMinor: '100' }],
      settings: { defaultMinor: '9900', version: 3 },
      regions: ['QLD'],
    });
    expect(calls.at(-1)).toEqual({
      name: 'own-amounts',
      input: { kind: 'areas', query: { view: 'own', region: 'QLD' } },
    });
    next = ok({ all: 2, own: 1, default: 1 });
    expect((await call('admin', 'get', `${base}/sellers/counts`, session)).body).toEqual({
      all: 2,
      own: 1,
      default: 1,
    });
    next = ok({ matched: 2, changed: 1, version: 4 });
    const change = { action: 'set', thresholdMinor: '100', expectedVersion: 3, ids: ['metro'] };
    const changed = await call('admin', 'post', `${base}/areas/bulk`, session, change);
    expect([changed.status, changed.body]).toEqual([200, { matched: 2, changed: 1, version: 4 }]);
    expect(calls.at(-1)).toEqual({ name: 'own-amount-bulk', input: { ...change, kind: 'areas' } });

    // An unknown list and an unknown field never reach a use case; the body cannot name the list.
    const before = calls.length;
    expect((await call('admin', 'get', `${base}/zones`, session)).status).toBe(400);
    for (const extra of [{ taxConfirmed: true }, { kind: 'sellers' }]) {
      const refused = await call('admin', 'post', `${base}/areas/bulk`, session, {
        ...change,
        ...extra,
      });
      expect(refused.status).toBe(400);
    }
    expect(calls).toHaveLength(before);
  });

  it('previews a quote for an admin', async () => {
    await boot();
    next = ok({
      enabled: true,
      currency: 'AUD',
      code: 'NONE',
      lines: [],
      shipping: [],
      applied: [],
      totals: {
        goodsGross: 0n,
        goodsDiscount: 0n,
        goodsNet: 0n,
        sellerShare: 0n,
        platformShare: 0n,
        shippingGross: 0n,
        shippingDiscount: 0n,
        shippingNet: 0n,
        payable: 0n,
      },
    });
    const body = {
      lines: [
        { id: 'l1', productId: PROMOTION, sellerId: SELLER, unitPriceMinor: '100', quantity: 1 },
      ],
    };
    const answer = await call('admin', 'post', '/promotions/admin/preview-quote', admin(), body);
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ enabled: true, totals: { payableMinor: '0' } });
    expect(calls.at(-1)).toEqual({ name: 'preview', input: body });

    // With a draft: the body goes to the use case whole, the answer names the draft.
    const draft = { promotionId: PROMOTION, limitedByCommission: true, commissionRateBps: 1500 };
    next = ok({ ...(next as { value: object }).value, draft });
    const tried = {
      ...body,
      promotion: { type: 'CART_DISCOUNT' },
      promotionId: PROMOTION,
      insideProductIds: [PROMOTION],
    };
    const second = await call('admin', 'post', '/promotions/admin/preview-quote', admin(), tried);
    expect(second.body).toMatchObject({ draft });
    expect(calls.at(-1)).toEqual({ name: 'preview', input: tried });
  });

  it('answers what the form of a promotion needs, never cached', async () => {
    await boot();
    next = ok({
      currency: 'AUD',
      timeZone: 'Australia/Brisbane',
      testModeOnly: true,
      testModeTypes: ['CASHBACK'],
      gifts: false,
      stepUpAbove: 200000n,
      sellerMaxDiscountBps: 7000,
      codeWarningBps: 1000,
      returningDays: 60,
      batchCodes: { maxPerBatch: 5000, maxPerPromotion: 50000 },
    });
    const answer = await call('admin', 'get', '/promotions/admin/form-options', admin());
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toContain('no-store');
    expect(answer.body).toMatchObject({ stepUpAboveMinor: '200000', testModeTypes: ['CASHBACK'] });
  });

  describe('personal coupons', () => {
    const COUPON = id<'Coupon'>(0xc001);
    const VIEW = {
      coupon: {
        id: COUPON,
        codeHash: 'f'.repeat(64),
        promotionId: PROMOTION,
        customerAccountId: CUSTOMER,
        source: 'GIFT',
        sourceRef: null,
        issueKey: 'gift-0001',
        amountMinor: 700n,
        testMode: false,
        endsAt: START.add({ hours: 24 }),
        grantedAt: START,
        grantedByAccountId: ADMIN,
        cancelledAt: null,
        cancelledByAccountId: null,
        cancelReason: null,
        maxUses: 2,
        uses: 1,
        confirmedUses: 0,
      },
      promotion: PROMOTION_VIEW,
      state: 'ready',
    };

    it('gives and cancels one for an admin, with CSRF and a closed body, and never shows its hash', async () => {
      await boot();
      const session = admin();
      const URL = `/promotions/admin/promotions/${PROMOTION}/coupons`;
      const body = { customerAccountId: CUSTOMER, amountMinor: '700', issueKey: 'gift-0001' };
      const gift = {
        id: id<'GiftCoupon'>(0xc111),
        promotionId: PROMOTION,
        customerAccountId: CUSTOMER,
        valueMinor: 1400n,
        currency: 'AUD',
        maxUses: 2,
        note: null,
        endsAt: null,
        status: 'GIVEN',
        overLimit: null,
        requestedAt: START,
        decidedAt: null,
        declineReason: null,
      };
      next = ok({ gift, coupon: VIEW });
      const granted = await call('admin', 'post', URL, session, body);
      expect(granted.status).toBe(201);
      expect(granted.headers['cache-control']).toBe('no-store');
      expect(granted.body).toMatchObject({ id: gift.id, status: 'GIVEN', valueMinor: '1400' });
      expect((granted.body as { coupon: unknown }).coupon).toEqual({
        id: COUPON,
        customerAccountId: CUSTOMER,
        promotionId: PROMOTION,
        promotionName: 'Platform cart',
        source: 'GIFT',
        sourceRef: null,
        state: 'ready',
        reward: { kind: 'FIXED', bps: null, amountMinor: '700' },
        currency: 'AUD',
        maxUses: 2,
        uses: 1,
        endsAt: START.add({ hours: 24 }).toString(),
        testMode: false,
        grantedAt: START.toString(),
        grantedByAccountId: ADMIN,
        cancelledAt: null,
        cancelReason: null,
      });
      expect(calls.at(-1)).toEqual({
        name: 'grant-coupon',
        input: { ...body, promotionId: PROMOTION },
      });
      expect((await call('admin', 'post', URL, { cookie: session.cookie }, body)).status).toBe(403);
      // Nobody names the source or the promotion in the body.
      for (const stray of [{ source: 'PACK' }, { promotionId: PROMOTION }]) {
        expect((await call('admin', 'post', URL, session, { ...body, ...stray })).status).toBe(400);
      }
      next = err({ code: 'promotions.tax-ruling-pending' });
      expect((await call('admin', 'post', URL, session, body)).status).toBe(409);

      next = ok(VIEW);
      const CANCEL = `/promotions/admin/coupons/${COUPON}/cancel`;
      expect((await call('admin', 'post', CANCEL, session, {})).status).toBe(200);
      expect(calls.at(-1)).toEqual({ name: 'cancel-coupon', input: { couponId: COUPON } });
      expect((await call('admin', 'post', CANCEL, session, { reason: 'x' })).status).toBe(400);
      expect((await call('admin', 'post', CANCEL, { cookie: session.cookie }, {})).status).toBe(
        403,
      );
    });

    it('lists a customer’s coupons for an admin and a customer’s own from their session', async () => {
      await boot();
      next = ok({ items: [VIEW], next: COUPON });
      const LIST = `/promotions/admin/customers/${CUSTOMER}/coupons`;
      const listed = await call('admin', 'get', `${LIST}?limit=1&after=${COUPON}`, admin());
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ items: [{ id: COUPON }], next: COUPON });
      expect(calls.at(-1)?.input).toEqual({ customerAccountId: CUSTOMER, limit: 1, after: COUPON });
      expect((await call('admin', 'get', `${LIST}?cursor=x`, admin())).status).toBe(400);

      const own = {
        id: COUPON,
        kind: 'coupon',
        use: 'COUPON-X',
        code: null,
        state: 'ready',
        currency: 'AUD',
        maxUses: 2,
        uses: 1,
        limitedItems: false,
      };
      next = ok({
        coupons: [
          {
            ...own,
            reward: { kind: 'PERCENT', bps: 1000 },
            capMinor: 1500n,
            minSpendMinor: null,
            endsAt: START,
            sellerId: SELLER,
            store: { name: 'Sample Bakery', slug: 'sample-bakery', logo: null },
          },
        ],
        canAddCode: true,
        firstOrder: {
          reward: { kind: 'fixed', amount: { amount: 800n, currency: 'AUD' } },
          cap: null,
          minSpend: { amount: 3000n, currency: 'AUD' },
          currency: 'AUD',
        },
      });
      const mine = await http()
        .get('/promotions/coupons/mine')
        .set({ 'x-market-id': code, ...customer() });
      expect(mine.status).toBe(200);
      expect(mine.headers['cache-control']).toBe('no-store');
      expect(mine.body).toEqual({
        coupons: [
          {
            ...own,
            reward: { kind: 'PERCENT', bps: 1000, amountMinor: null },
            capMinor: '1500',
            minSpendMinor: null,
            endsAt: START.toString(),
            // Public fields only: no seller id, no logo reference.
            store: { name: 'Sample Bakery', slug: 'sample-bakery' },
          },
        ],
        canAddCode: true,
        firstOrder: {
          reward: { kind: 'FIXED', bps: null, amountMinor: '800' },
          currency: 'AUD',
          capMinor: null,
          minSpendMinor: '3000',
        },
      });
      expect(actors.at(-1)).toBe('customer');
    });

    it('answers the customer’s reward history, page by page, no-store', async () => {
      await boot();
      const history = (query: string, headers: Record<string, string> = customer()) =>
        http()
          .get(`/promotions/rewards/history${query}`)
          .set({ 'x-market-id': code, ...headers });
      next = ok({
        currency: 'AUD',
        items: [{ id: COUPON, kind: 'coupon-used', at: START, amountMinor: -500n, orderId: null }],
        nextCursor: 'abc',
      });
      const page = await history('?limit=3&cursor=xyz');
      expect(page.status).toBe(200);
      expect(page.headers['cache-control']).toBe('no-store');
      expect(page.body).toEqual({
        currency: 'AUD',
        items: [
          {
            id: COUPON,
            kind: 'coupon-used',
            at: START.toString(),
            amountMinor: '-500',
            orderId: null,
          },
        ],
        nextCursor: 'abc',
      });
      expect(calls.at(-1)).toEqual({ name: 'reward-history', input: { limit: 3, cursor: 'xyz' } });
      expect(actors.at(-1)).toBe('customer');
      expect((await history('?customerAccountId=1')).status).toBe(400);
      next = err({ code: 'promotions.unavailable' });
      expect((await history('')).status).toBe(503);
    });

    it('adds a code to the customer’s account, with CSRF, a closed body and Retry-After', async () => {
      await boot();
      const session = customer();
      const post = (headers: Record<string, string>, body: object) =>
        http()
          .post('/promotions/coupons')
          .set({ 'x-market-id': code, ...headers })
          .send(body);
      const item = {
        id: COUPON,
        kind: 'code',
        use: 'SPRING10',
        code: 'SPRING10',
        state: 'ready',
        currency: 'AUD',
        maxUses: null,
        uses: 0,
        limitedItems: true,
        capMinor: null,
        endsAt: null,
      };
      next = ok({
        coupon: { ...item, reward: { kind: 'FIXED', amount: 500n }, minSpendMinor: 3000n },
        refusal: null,
      });
      const added = await post(session, { code: 'spring10' });
      expect(added.status).toBe(200);
      expect(added.headers['cache-control']).toBe('no-store');
      expect(added.body).toEqual({
        coupon: {
          ...item,
          reward: { kind: 'FIXED', bps: null, amountMinor: '500' },
          minSpendMinor: '3000',
        },
        refusal: null,
      });
      expect(calls.at(-1)).toEqual({
        name: 'save-code',
        input: { code: 'spring10', clientOrigin: expect.any(String) as string },
      });
      expect(actors.at(-1)).toBe('customer');

      next = ok({ coupon: null, refusal: 'not-usable' });
      const refused = await post(session, { code: 'NOSUCHCODE' });
      expect([refused.status, refused.body]).toEqual([
        200,
        { coupon: null, refusal: 'not-usable' },
      ]);
      expect((await post({ cookie: session.cookie }, { code: 'X' })).status).toBe(403);
      expect((await post(session, { code: 'X', customerAccountId: ADMIN })).status).toBe(400);
      next = err({ code: 'request.throttled', retryAfterSeconds: 42 });
      const throttled = await post(session, { code: 'X' });
      expect(throttled.status).toBe(429);
      expect(throttled.headers['retry-after']).toBe('42');
      expect(throttled.body).toEqual({ statusCode: 429, code: 'request.throttled' });
    });
  });

  describe('the coupons super list and apology coupons', () => {
    const APOLOGY = id<'CouponApology'>(0xc101);
    const ORDER = id<'Order'>(0x0a01);
    const OPTIONS = {
      currency: 'AUD',
      timeZone: 'Australia/Brisbane',
      testModeOnly: true,
      promotions: [
        {
          id: PROMOTION,
          name: 'Sorry',
          reward: { kind: 'FIXED', amount: 2000n },
          perUseMinor: 2000n,
          currency: 'AUD',
          endsAt: null,
          testMode: true,
        },
      ],
    };
    const apology = {
      id: APOLOGY,
      promotionId: PROMOTION,
      customerAccountId: CUSTOMER,
      orderId: ORDER,
      amountMinor: 2500n,
      currency: 'AUD',
      reason: 'LATE_DELIVERY',
      note: 'Two days late',
      endsAt: null,
      issueKey: 'sorry-0001',
      localMonth: '2026-10',
      status: 'PENDING',
      overLimit: 'ORDER',
      requestedBy: ADMIN,
      requestedAt: START,
      decidedBy: null,
      decidedAt: null,
      declineReason: null,
      couponId: null,
    };
    const APOLOGY_BODY = {
      id: APOLOGY,
      status: 'PENDING',
      overLimit: 'ORDER',
      customerAccountId: CUSTOMER,
      orderId: ORDER,
      promotionId: PROMOTION,
      amountMinor: '2500',
      currency: 'AUD',
      reason: 'LATE_DELIVERY',
      note: 'Two days late',
      endsAt: null,
      requestedAt: START.toString(),
      decidedAt: null,
      declineReason: null,
    };

    it('answers the list, its counts and its file', async () => {
      await boot();
      const session = admin();
      const row = {
        id: id<'Coupon'>(0xc001),
        kind: 'PERSONAL',
        promotionId: PROMOTION,
        name: 'Gift',
        code: null,
        status: 'ACTIVE',
        testMode: true,
        reward: { kind: 'FIXED', amount: 700n },
        currency: 'AUD',
        uses: 0,
        maxUses: 1,
        codes: null,
        groupId: null,
        personal: {
          customerAccountId: CUSTOMER,
          source: 'APOLOGY',
          state: 'ready',
          apologyReason: 'WRONG_ITEM',
        },
        endsAt: null,
        createdAt: START,
        costMinor: 0n,
      };
      const page = {
        view: 'all',
        total: 1,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      };
      next = ok({ ...page, items: [row] });
      const LIST = '/promotions/admin/coupons/list';
      const list = await call('admin', 'get', `${LIST}?kind=PERSONAL`, session);
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(calls.at(-1)).toEqual({ name: 'coupon-list', input: { query: { kind: 'PERSONAL' } } });
      expect(list.body).toEqual({
        ...page,
        items: [
          {
            ...row,
            reward: { kind: 'FIXED', bps: null, amountMinor: '700' },
            createdAt: START.toString(),
            costMinor: '0',
          },
        ],
      });
      next = ok({ counts: { all: 1 }, testModeOnly: true });
      const counts = await call('admin', 'get', `${LIST}/counts`, session);
      expect(counts.body).toEqual({ counts: { all: 1 }, testModeOnly: true });
      next = err({ code: 'batch.too-large', max: 10_000, total: 12_000 });
      const large = await call('admin', 'get', `${LIST}/export`, session);
      expect(large.status).toBe(413);
      expect(calls.at(-1)?.name).toBe('coupon-export');
    });

    it('offers what the two forms need', async () => {
      await boot();
      const promotions = [
        {
          ...OPTIONS.promotions[0],
          reward: { kind: 'FIXED', bps: null, amountMinor: '2000' },
          perUseMinor: '2000',
        },
      ];
      next = ok({
        ...OPTIONS,
        limits: { perCustomerMonthlyMinor: 2000n, monthlyPerStaffMinor: 20_000n },
        usedInMonthMinor: 500n,
      });
      const gifts = await call('admin', 'get', '/promotions/admin/coupon-options', admin());
      expect(gifts.body).toEqual({
        ...OPTIONS,
        promotions,
        perCustomerMonthlyMinor: '2000',
        monthlyMinor: '20000',
        usedInMonthMinor: '500',
      });
      next = ok({
        ...OPTIONS,
        limits: { perOrderMinor: 2000n, monthlyPerStaffMinor: 20_000n },
        usedInMonthMinor: 500n,
      });
      const own = await call('admin', 'get', '/promotions/admin/apology-coupons/options', admin());
      expect(calls.at(-1)?.name).toBe('apology-options');
      expect(own.body).toEqual({
        ...OPTIONS,
        promotions,
        perOrderMinor: '2000',
        monthlyMinor: '20000',
        usedInMonthMinor: '500',
      });
    });

    it('gives, lists, approves and declines, with CSRF and closed bodies', async () => {
      await boot();
      const session = admin();
      const URL = '/promotions/admin/apology-coupons';
      const body = {
        customerAccountId: CUSTOMER,
        orderId: ORDER,
        promotionId: PROMOTION,
        amountMinor: '2500',
        reason: 'LATE_DELIVERY',
        issueKey: 'sorry-0001',
      };
      next = ok({ apology, coupon: null });
      const asked = await call('admin', 'post', URL, session, body);
      expect(asked.status).toBe(201);
      expect(asked.headers['cache-control']).toBe('no-store');
      expect(asked.body).toEqual({ ...APOLOGY_BODY, coupon: null });
      expect(calls.at(-1)).toEqual({ name: 'give-apology', input: body });
      expect((await call('admin', 'post', URL, { cookie: session.cookie }, body)).status).toBe(403);
      expect((await call('admin', 'post', URL, session, { ...body, status: 'x' })).status).toBe(
        400,
      );
      next = err({ code: 'promotions.own-account' });
      expect((await call('admin', 'post', URL, session, body)).status).toBe(409);

      next = ok({
        items: [
          { apology, promotionName: 'Sorry', requestedByLabel: 'Sam Staff', isOwnRequest: true },
        ],
        total: 1,
        seesCustomers: true,
      });
      const waiting = await call('admin', 'get', `${URL}/pending`, session);
      expect(waiting.body).toEqual({
        items: [
          {
            ...APOLOGY_BODY,
            promotionName: 'Sorry',
            requestedByName: 'Sam Staff',
            isOwnRequest: true,
          },
        ],
        total: 1,
      });

      const APPROVE = `${URL}/${APOLOGY}/approve`;
      next = err({
        code: 'second-factor.required',
        actionKey: 'promotions.platform-funding.approve',
      });
      const locked = await call('admin', 'post', APPROVE, session, {});
      expect(locked.status).toBe(403);
      expect(locked.body).toMatchObject({
        details: { actionKey: 'promotions.platform-funding.approve' },
      });
      expect(calls.at(-1)).toEqual({ name: 'approve-apology', input: { apologyId: APOLOGY } });
      expect((await call('admin', 'post', APPROVE, { cookie: session.cookie }, {})).status).toBe(
        403,
      );
      expect((await call('admin', 'post', APPROVE, session, { force: true })).status).toBe(400);
      next = err({ code: 'promotions.approver-is-requester' });
      expect((await call('admin', 'post', APPROVE, session, {})).status).toBe(409);

      const DECLINE = `${URL}/${APOLOGY}/decline`;
      next = ok({ apology: { ...apology, status: 'DECLINED' }, coupon: null });
      const declined = await call('admin', 'post', DECLINE, session, { reason: 'DUPLICATE' });
      expect(declined.status).toBe(200);
      expect(declined.body).toEqual({
        ...APOLOGY_BODY,
        status: 'DECLINED',
        customerAccountId: null,
      });
      expect(calls.at(-1)?.input).toEqual({ apologyId: APOLOGY, reason: 'DUPLICATE' });
      // The path says which one, never the body.
      const stray = { reason: 'DUPLICATE', apologyId: ORDER };
      expect((await call('admin', 'post', DECLINE, session, stray)).status).toBe(400);
    });

    it('approves and declines a promotion above the limit for one buyer, with CSRF and no body', async () => {
      await boot();
      const session = admin();
      const APPROVAL = id<'PromotionApproval'>(0xa11);
      const URL = `/promotions/admin/promotion-approvals/${APPROVAL}`;
      for (const [verb, status] of [
        ['approve', 'ACTIVE'],
        ['decline', 'REJECTED'],
      ] as const) {
        next = ok({ promotionId: PROMOTION, status });
        const done = await call('admin', 'post', `${URL}/${verb}`, session, {});
        expect(done.status).toBe(200);
        expect(done.body).toEqual({ promotionId: PROMOTION, status });
        expect(calls.at(-1)).toEqual({
          name: `${verb}-promotion`,
          input: { approvalId: APPROVAL },
        });
        const noCsrf = await call(
          'admin',
          'post',
          `${URL}/${verb}`,
          { cookie: session.cookie },
          {},
        );
        expect(noCsrf.status).toBe(403);
        const stray = await call('admin', 'post', `${URL}/${verb}`, session, { force: true });
        expect(stray.status).toBe(400);
        next = err({ code: 'promotions.invalid-state' });
        expect((await call('admin', 'post', `${URL}/${verb}`, session, {})).status).toBe(409);
      }
    });

    it('lists, approves and declines the gifts above a limit, with CSRF and closed bodies', async () => {
      await boot();
      const session = admin();
      const GIFT = id<'GiftCoupon'>(0xc111);
      const URL = '/promotions/admin/gift-coupons';
      const gift = {
        id: GIFT,
        promotionId: PROMOTION,
        customerAccountId: CUSTOMER,
        amountMinor: 1500n,
        capMinor: null,
        maxUses: 2,
        valueMinor: 3000n,
        currency: 'AUD',
        note: 'Prize',
        endsAt: null,
        issueKey: 'gift-0001',
        localMonth: '2026-10',
        status: 'PENDING',
        overLimit: 'CUSTOMER',
        requestedBy: ADMIN,
        requestedAt: START,
        decidedBy: null,
        decidedAt: null,
        declineReason: null,
        couponId: null,
      };
      const BODY = {
        id: GIFT,
        status: 'PENDING',
        overLimit: 'CUSTOMER',
        customerAccountId: CUSTOMER,
        promotionId: PROMOTION,
        valueMinor: '3000',
        currency: 'AUD',
        maxUses: 2,
        note: 'Prize',
        endsAt: null,
        requestedAt: START.toString(),
        decidedAt: null,
        declineReason: null,
      };
      next = ok({
        items: [{ gift, promotionName: 'Gift', requestedByLabel: null, isOwnRequest: false }],
        total: 1,
        seesCustomers: false,
      });
      const waiting = await call('admin', 'get', `${URL}/pending`, session);
      expect(waiting.headers['cache-control']).toBe('no-store');
      expect(waiting.body).toEqual({
        items: [
          {
            ...BODY,
            customerAccountId: null,
            promotionName: 'Gift',
            requestedByName: null,
            isOwnRequest: false,
          },
        ],
        total: 1,
      });
      // One asked for above a limit answers without a coupon.
      next = ok({ gift, coupon: null });
      const asked = await call(
        'admin',
        'post',
        `/promotions/admin/promotions/${PROMOTION}/coupons`,
        session,
        { customerAccountId: CUSTOMER, issueKey: 'gift-0001', note: 'Prize' },
      );
      expect(asked.status).toBe(201);
      expect(asked.body).toEqual({ ...BODY, coupon: null });

      const APPROVE = `${URL}/${GIFT}/approve`;
      next = ok({ gift: { ...gift, status: 'APPROVED' }, coupon: null });
      const approved = await call('admin', 'post', APPROVE, session, {});
      expect(approved.status).toBe(200);
      // Whoever decides may not be allowed to see whose it is.
      expect(approved.body).toEqual({ ...BODY, status: 'APPROVED', customerAccountId: null });
      expect(calls.at(-1)).toEqual({ name: 'approve-gift', input: { giftId: GIFT } });
      const bare = { cookie: session.cookie };
      expect((await call('admin', 'post', APPROVE, bare, {})).status).toBe(403);
      expect((await call('admin', 'post', APPROVE, session, { force: true })).status).toBe(400);
      next = err({ code: 'promotions.gift-coupon-decided' });
      expect((await call('admin', 'post', APPROVE, session, {})).status).toBe(409);

      const DECLINE = `${URL}/${GIFT}/decline`;
      next = ok({ gift: { ...gift, status: 'DECLINED' }, coupon: null });
      const reason = { reason: 'WRONG_CUSTOMER' };
      expect((await call('admin', 'post', DECLINE, session, reason)).status).toBe(200);
      expect(calls.at(-1)).toEqual({ name: 'decline-gift', input: { giftId: GIFT, ...reason } });
      expect((await call('admin', 'post', DECLINE, bare, reason)).status).toBe(403);
      const stray = { ...reason, giftId: PROMOTION };
      expect((await call('admin', 'post', DECLINE, session, stray)).status).toBe(400);
    });
  });

  describe('the buyer referral reward and its referrals', () => {
    const PROGRAM = '/promotions/admin/referral-program';
    const REFERRALS = '/promotions/admin/referrals';
    const REFERRAL = id<'Referral'>(0xc201);
    const ORDER = id<'Order'>(0x0a01);
    const rewards = {
      referrer: { creditMinor: 700n, coupon: null, points: { count: 300, worthMinor: 250n } },
      referee: {
        creditMinor: null,
        coupon: { promotionId: PROMOTION, amountMinor: 600n, days: 30 },
        points: null,
      },
    };
    const TERMS = {
      id: id<'ReferralTerms'>(0xc202),
      version: 3,
      promotionId: PROMOTION,
      enabled: true,
      testMode: true,
      currency: 'AUD',
      minFirstOrderMinor: 5000n,
      qualifyWithinDays: 30,
      maxRewardedPerReferrer: 5,
      monthlyBudgetMinor: 100_000n,
      ...rewards,
      publishedAt: START,
      publishedBy: ADMIN,
    };
    const REWARDS_BODY = {
      referrer: { creditMinor: '700', coupon: null, points: 300 },
      referee: {
        creditMinor: null,
        coupon: { promotionId: PROMOTION, amountMinor: '600', days: 30 },
        points: null,
      },
    };
    const DRAFT_BODY = {
      enabled: true,
      testMode: true,
      minFirstOrderMinor: '5000',
      qualifyWithinDays: 30,
      maxRewardedPerReferrer: 5,
      monthlyBudgetMinor: '100000',
      ...REWARDS_BODY,
    };
    // Neither the carrier promotion nor the account that published it is in a body.
    const TERMS_BODY = {
      ...DRAFT_BODY,
      id: TERMS.id,
      version: 3,
      currency: 'AUD',
      publishedAt: START.toString(),
    };

    it('reads the program, its versions and its coupon promotions, never cached', async () => {
      await boot();
      const session = admin();
      const view = { currency: 'AUD', timeZone: 'Australia/Brisbane', testModeOnly: true };
      const limits = { maxRewardedPerReferrer: 10, qualifyWithinDays: 30 };
      next = ok({
        ...view,
        current: TERMS,
        limits: { ...limits, maxRewardMinor: 2000n },
        usedInMonthMinor: 1300n,
      });
      const program = await call('admin', 'get', PROGRAM, session);
      expect(program.status).toBe(200);
      expect(program.headers['cache-control']).toBe('no-store');
      expect(program.body).toEqual({
        ...view,
        current: TERMS_BODY,
        limits: { ...limits, maxRewardMinor: '2000' },
        usedInMonthMinor: '1300',
      });
      next = ok({ items: [{ terms: TERMS, publishedByName: 'Sara' }], next: 3 });
      const versions = await call('admin', 'get', `${PROGRAM}/versions?before=4`, session);
      expect(calls.at(-1)).toEqual({ name: 'referral-versions', input: { before: '4' } });
      expect(versions.body).toEqual({
        items: [{ ...TERMS_BODY, publishedByName: 'Sara' }],
        next: 3,
      });
      const known = calls.length;
      expect((await call('admin', 'get', `${PROGRAM}/versions?after=4`, session)).status).toBe(400);
      expect(calls).toHaveLength(known);
      next = ok({ ...view, promotions: [] });
      const options = await call('admin', 'get', `${PROGRAM}/options`, session);
      expect(options.body).toEqual({ ...view, promotions: [] });
      expect(calls.at(-1)?.name).toBe('referral-options');
    });

    it('checks, publishes and turns off, with CSRF and closed bodies', async () => {
      await boot();
      const session = admin();
      next = ok({
        fields: [],
        taxRulingPending: false,
        cost: {
          lines: [{ kind: 'REFERRER_CREDIT', amountMinor: 700n }],
          totalMinor: 700n,
          friendsAMonth: 142n,
          payback: { orderMinor: 8000n, keptMinor: 638n, orders: 2n },
        },
        usedInMonthMinor: 0n,
        couponEndsSoon: ['referee'],
      });
      const preview = await call('admin', 'post', `${PROGRAM}/preview`, session, DRAFT_BODY);
      expect(preview.status).toBe(200);
      expect(calls.at(-1)).toEqual({ name: 'referral-preview', input: DRAFT_BODY });
      expect(preview.body).toEqual({
        fields: [],
        taxRulingPending: false,
        cost: {
          lines: [{ kind: 'REFERRER_CREDIT', amountMinor: '700' }],
          totalMinor: '700',
          friendsAMonth: 142,
          payback: { orderMinor: '8000', keptMinor: '638', orders: 2 },
        },
        usedInMonthMinor: '0',
        couponEndsSoon: ['referee'],
      });

      const body = { ...DRAFT_BODY, expectedVersion: 2 };
      next = ok(TERMS);
      const published = await call('admin', 'post', `${PROGRAM}/publish`, session, body);
      expect([published.status, published.body]).toEqual([200, TERMS_BODY]);
      expect(calls.at(-1)).toEqual({ name: 'referral-publish', input: body });
      const off = await call('admin', 'post', `${PROGRAM}/turn-off`, session, {});
      expect([off.status, off.body]).toEqual([200, TERMS_BODY]);

      const known = calls.length;
      for (const [path, sent] of [
        ['preview', body],
        ['publish', { ...body, currency: 'AUD' }],
        ['turn-off', { enabled: false }],
      ] as const) {
        const stray = await call('admin', 'post', `${PROGRAM}/${path}`, session, sent);
        expect([path, stray.status]).toEqual([path, 400]);
        const { cookie } = session;
        const forged = await call('admin', 'post', `${PROGRAM}/${path}`, { cookie }, {});
        expect([path, forged.status]).toEqual([path, 403]);
      }
      expect(calls).toHaveLength(known);

      next = err({
        code: 'second-factor.required',
        actionKey: 'promotions.platform-funding.approve',
      });
      const code = await call('admin', 'post', `${PROGRAM}/publish`, session, body);
      expect(code.status).toBe(403);
      next = err({ code: 'promotions.referral-program-changed' });
      const stale = await call('admin', 'post', `${PROGRAM}/publish`, session, body);
      expect(stale.status).toBe(409);
    });

    it('answers the list of referrals, its counts and its file', async () => {
      await boot();
      const session = admin();
      const page = {
        view: 'review',
        currency: 'AUD',
        total: 1,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
      };
      const REOPENED = { from: 'SAME_PAYMENT', reason: 'SHARED_CARD', ticketRef: 'SUP-1' };
      const row = {
        id: REFERRAL,
        status: 'HELD',
        people: null,
        orderId: ORDER,
        holdReasons: ['SAME_ADDRESS'],
        releaseRequestedAt: null,
        rejectReason: null,
        decidedAt: null,
        decidedByPerson: false,
        costMinor: null,
      };
      next = ok({
        ...page,
        items: [
          {
            ...row,
            joinedAt: START,
            expiresAt: START.add({ hours: 24 }),
            heldAt: START,
            dueAt: null,
            lastCheck: { at: START, findings: ['SAME_CARD'] },
            reopened: { ...REOPENED, at: START, by: ORDER },
            terms: TERMS,
          },
        ],
      });
      const list = await call('admin', 'get', `${REFERRALS}?view=review`, session);
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(calls.at(-1)).toEqual({ name: 'referral-list', input: { query: { view: 'review' } } });
      expect(list.body).toEqual({
        ...page,
        items: [
          {
            ...row,
            joinedAt: START.toString(),
            expiresAt: START.add({ hours: 24 }).toString(),
            heldAt: START.toString(),
            dueAt: null,
            lastCheck: { at: START.toString(), findings: ['SAME_CARD'] },
            reopened: { ...REOPENED, at: START.toString() },
            terms: { version: 3, testMode: true, minFirstOrderMinor: '5000', ...REWARDS_BODY },
          },
        ],
      });
      const counts = { all: 1, waiting: 0, review: 1, rewarded: 0, refused: 0, expired: 0 };
      next = ok(counts);
      expect((await call('admin', 'get', `${REFERRALS}/counts`, session)).body).toEqual({ counts });
      next = err({ code: 'batch.too-large', max: 10_000, total: 12_000 });
      const large = await call('admin', 'get', `${REFERRALS}/export`, session);
      expect(large.status).toBe(413);
      expect(calls.at(-1)?.name).toBe('referral-export');
    });

    it('asks for a look or a release and refuses, with CSRF and closed bodies', async () => {
      await boot();
      const session = admin();
      const REFUSE = { reason: 'NOT_GENUINE' };
      for (const [path, name, status, body] of [
        ['check', 'referral-check', 202, {}],
        ['release', 'referral-release', 202, { seenCheckAt: null }],
        ['refuse', 'referral-refuse', 200, REFUSE],
        ['reopen', 'referral-reopen', 202, { reason: 'NEW_FACTS', ticketRef: 'SUP-1042' }],
      ] as const) {
        const url = `${REFERRALS}/${REFERRAL}/${path}`;
        next = ok({ referralId: REFERRAL });
        const done = await call('admin', 'post', url, session, body);
        expect([done.status, done.body]).toEqual([status, { id: REFERRAL }]);
        expect(calls.at(-1)).toEqual({ name, input: { ...body, referralId: REFERRAL } });
        const known = calls.length;
        const stray = await call('admin', 'post', url, session, { ...body, referralId: ORDER });
        expect(stray.status).toBe(400);
        const { cookie } = session;
        expect((await call('admin', 'post', url, { cookie }, body)).status).toBe(403);
        expect(calls).toHaveLength(known);
        next = err({ code: 'promotions.referral-decided' });
        expect((await call('admin', 'post', url, session, body)).status).toBe(409);
      }
    });
  });

  describe('phase 3: referral and credits', () => {
    const CREDIT = id<'PromotionCredit'>(0xc001);

    it('reads the customer’s own upcoming cashback, never cached, display only', async () => {
      await boot();
      const ORDER = id<'Order'>(0x0a01);
      next = ok({
        cashback: [
          {
            orderId: ORDER,
            amountMinor: 400n,
            currency: 'AUD',
            creditOn: START.add({ hours: 24 }),
          },
          { orderId: ORDER, amountMinor: 5n, currency: 'AUD', creditOn: null },
        ],
      });
      const response = await http()
        .get(`/promotions/cashback/upcoming?orderId=${ORDER}`)
        .set({ 'x-market-id': code, ...customer() });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        cashback: [
          {
            orderId: ORDER,
            amountMinor: '400',
            currency: 'AUD',
            creditOn: START.add({ hours: 24 }).toString(),
          },
          { orderId: ORDER, amountMinor: '5', currency: 'AUD', creditOn: null },
        ],
      });
      expect(calls.at(-1)).toEqual({ name: 'upcoming-cashback', input: { orderId: ORDER } });
      await http()
        .get('/promotions/cashback/upcoming')
        .set({ 'x-market-id': code, ...customer() });
      expect(calls.at(-1)).toEqual({ name: 'upcoming-cashback', input: {} });
      next = err({ code: 'validation.failed', fields: [{ path: 'orderId', code: 'value' }] });
      expect(
        (
          await http()
            .get('/promotions/cashback/upcoming?orderId=x')
            .set({ 'x-market-id': code, ...customer() })
        ).status,
      ).toBe(400);
    });

    it('reads the customer’s own referral code, never cached, with amounts as digit strings', async () => {
      await boot();
      next = ok({
        code: 'ABCDEFGH2345',
        referrerRewardMinor: 1000n,
        refereeRewardMinor: 1000n,
        referrer: { creditMinor: 1000n, coupon: null },
        referee: {
          creditMinor: null,
          coupon: { amountMinor: 1000n, days: 30, minSpendMinor: 4000n },
        },
        minFirstOrderMinor: 5000n,
        qualifyWithinDays: 30,
        testMode: false,
        currency: 'AUD',
        maxRewarded: 10,
        pending: 1,
        qualified: 2,
        earnedMinor: 2000n,
      });
      const response = await http()
        .get('/promotions/referral/me')
        .set({ 'x-market-id': code, ...customer() });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        code: 'ABCDEFGH2345',
        referrerRewardMinor: '1000',
        refereeRewardMinor: '1000',
        referrer: {
          creditMinor: '1000',
          couponMinor: null,
          couponDays: null,
          couponMinSpendMinor: null,
        },
        referee: {
          creditMinor: null,
          couponMinor: '1000',
          couponDays: 30,
          couponMinSpendMinor: '4000',
        },
        minFirstOrderMinor: '5000',
        qualifyWithinDays: 30,
        testMode: false,
        currency: 'AUD',
        maxRewarded: 10,
        pending: 1,
        qualified: 2,
        earnedMinor: '2000',
      });
      expect(actors).toEqual(['customer']);
      // Without a session the use case sees an anonymous actor and refuses it (access declaration).
      await http().get('/promotions/referral/me').set({ 'x-market-id': code });
      expect(actors).toEqual(['customer', 'anonymous']);
    });

    it('tells anybody what a friend’s invite gives, without a session', async () => {
      await boot();
      const offer = {
        refereeRewardMinor: 1000n,
        referee: { creditMinor: 1000n, coupon: null },
        currency: 'AUD',
        minFirstOrderMinor: 5000n,
        qualifyWithinDays: 30,
      };
      next = ok(offer);
      const URL = '/promotions/referral-offer';
      const response = await http().get(URL).set({ 'x-market-id': code });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        refereeRewardMinor: '1000',
        referee: {
          creditMinor: '1000',
          couponMinor: null,
          couponDays: null,
          couponMinSpendMinor: null,
        },
        currency: 'AUD',
        minFirstOrderMinor: '5000',
        qualifyWithinDays: 30,
      });
      expect(calls.at(-1)).toEqual({ name: 'referral-offer', input: {} });
      next = err({ code: 'promotions.not-found' });
      expect((await http().get(URL).set({ 'x-market-id': code })).status).toBe(404);
    });

    it('gives the invite the customer joined by, or null', async () => {
      await boot();
      const expiresAt = START.add({ hours: 24 });
      next = ok({
        canJoin: false,
        invite: {
          state: 'waiting',
          refereeRewardMinor: 1000n,
          referee: { creditMinor: 1000n, coupon: null },
          currency: 'AUD',
          minFirstOrderMinor: 0n,
          expiresAt,
        },
      });
      const read = () =>
        http()
          .get('/promotions/referral/invite')
          .set({ 'x-market-id': code, ...customer() });
      const response = await read();
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toMatchObject({
        canJoin: false,
        invite: { state: 'waiting', minFirstOrderMinor: '0', expiresAt: expiresAt.toString() },
      });
      next = ok({ canJoin: true, invite: null });
      expect((await read()).body).toEqual({ canJoin: true, invite: null });
      await http().get('/promotions/referral/invite').set({ 'x-market-id': code });
      expect(actors).toEqual(['customer', 'customer', 'anonymous']);
    });

    it('applies a code with CSRF, a closed JSON body and the use case’s refusals', async () => {
      await boot();
      const session = customer();
      const URL = '/promotions/referral/apply';
      const send = (headers: Record<string, string>, payload: object) =>
        http()
          .post(URL)
          .set({ 'x-market-id': code, ...headers })
          .send(payload);
      next = ok({ status: 'PENDING', expiresAt: START.add({ hours: 24 }) });
      const applied = await send(session, { code: 'ABCDEFGH2345' });
      expect(applied.status).toBe(200);
      expect(applied.body).toEqual({
        status: 'PENDING',
        expiresAt: START.add({ hours: 24 }).toString(),
      });
      expect(calls.at(-1)).toEqual({
        name: 'apply-referral',
        input: { code: 'ABCDEFGH2345', clientOrigin: expect.any(String) as string },
      });
      expect((await send({ cookie: session.cookie }, { code: 'X' })).status).toBe(403);
      const stray = await send(session, { code: 'X', accountId: CUSTOMER });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
      });
      for (const [error, status] of [
        [{ code: 'promotions.referral-not-eligible' }, 409],
        [{ code: 'promotions.not-found' }, 404],
        [{ code: 'promotions.disabled' }, 404],
        [{ code: 'promotions.unavailable' }, 503],
      ] as const) {
        next = err(error);
        expect((await send(session, { code: 'ABCDEFGH2345' })).status).toBe(status);
      }
      next = err({ code: 'request.throttled', retryAfterSeconds: 42 });
      const throttled = await send(session, { code: 'ABCDEFGH2345' });
      expect(throttled.status).toBe(429);
      expect(throttled.headers['retry-after']).toBe('42');
    });

    it('lists the credits of a promotion for an admin, closed query, digits for amounts', async () => {
      await boot();
      const URL = `/promotions/admin/promotions/${PROMOTION}/credits`;
      next = ok({
        nextCursor: 'abc_DEF-1',
        items: [
          {
            id: CREDIT,
            promotionId: PROMOTION,
            kind: 'CASHBACK',
            recipientAccountId: CUSTOMER,
            orderId: null,
            sourceKind: 'SELLER_ORDER',
            sourceId: 'x',
            amountMinor: 250n,
            currency: 'AUD',
            takenBackMinor: 50n,
            status: 'RECORDED',
            failureCode: null,
            walletJournalId: null,
            idempotencyKey: 'promotions:cashback:x',
            createdAt: START,
            settledAt: START,
          },
        ],
      });
      const response = await call('admin', 'get', `${URL}?limit=5&cursor=abc_DEF-1`, admin());
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(itemsOf(response)[0]).toMatchObject({
        id: CREDIT,
        amountMinor: '250',
        takenBackMinor: '50',
        walletGrantId: null,
        status: 'RECORDED',
      });
      expect(itemsOf(response)[0]).not.toHaveProperty('idempotencyKey');
      expect(response.body).toMatchObject({ nextCursor: 'abc_DEF-1' });
      expect(calls.at(-1)).toEqual({
        name: 'credits',
        input: { promotionId: PROMOTION, limit: 5, cursor: 'abc_DEF-1' },
      });
      const stray = await call('admin', 'get', `${URL}?offset=1`, admin());
      expect(stray.status).toBe(400);
    });

    it('lists the promotions a customer used for an admin, closed query, no code hash', async () => {
      await boot();
      const URL = `/promotions/admin/customers/${CUSTOMER}/usages`;
      next = ok({
        nextCursor: 'abc_DEF-2',
        items: [
          {
            promotionName: 'Spring sale',
            record: {
              id: 'r1',
              orderId: 'o1',
              promotionKey: PROMOTION,
              promotionId: PROMOTION,
              kind: 'PROMOTION',
              customerAccountId: CUSTOMER,
              codeHash: 'secret-hash',
              currency: 'AUD',
              amount: 450n,
              sellerShare: 0n,
              platformShare: 450n,
              units: null,
              budgetMonth: null,
              status: 'CONFIRMED',
              releaseReason: null,
              reservedAt: START,
              confirmedAt: START,
              releasedAt: null,
            },
          },
        ],
      });
      const response = await call('admin', 'get', `${URL}?limit=5&cursor=abc_DEF-2`, admin());
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(itemsOf(response)[0]).toEqual({
        id: 'r1',
        orderId: 'o1',
        kind: 'PROMOTION',
        promotionId: PROMOTION,
        promotionName: 'Spring sale',
        amountMinor: '450',
        currency: 'AUD',
        usedCode: true,
        status: 'CONFIRMED',
        releaseReason: null,
        usedAt: START.toString(),
        confirmedAt: START.toString(),
        releasedAt: null,
      });
      expect(JSON.stringify(response.body)).not.toContain('secret-hash');
      expect(response.body).toMatchObject({ nextCursor: 'abc_DEF-2' });
      expect(calls.at(-1)).toEqual({
        name: 'customer-usages',
        input: { customerAccountId: CUSTOMER, limit: 5, cursor: 'abc_DEF-2' },
      });
      const stray = await call('admin', 'get', `${URL}?offset=1`, admin());
      expect(stray.status).toBe(400);
      next = err({ code: 'access.denied' });
      expect((await call('admin', 'get', URL, admin())).status).toBe(403);
    });
  });

  it('lets a seller list, create, edit, pause, resume and opt in, and takes no seller id from the request', async () => {
    await boot();
    const session = seller();
    next = ok([OWN_VIEW]);
    const listed = await call('seller', 'get', '/promotions/seller/promotions', session);
    expect(listed.status).toBe(200);
    expect(itemsOf(listed)[0]).toMatchObject({ id: PROMOTION, usesCount: 3, spentMinor: '900' });
    expect(itemsOf(listed)[0]).not.toHaveProperty('usage');
    // The address of the panel's Exclusive perks page: `limit` arrives as text, the use case takes a number.
    next = ok([OWN_VIEW]);
    const perks = '/promotions/seller/promotions?type=CASHBACK&limit=100';
    expect((await call('seller', 'get', perks, session)).status).toBe(200);
    expect(calls.at(-1)).toEqual({ name: 'list-own', input: { limit: 100 } });

    next = ok(OWN_VIEW);
    const saleBody = {
      type: 'SELLER_SALE',
      name: 'Sale',
      funding: 'SELLER',
      startsAt: START.toString(),
      reward: { kind: 'PERCENT', bps: 1000 },
      productIds: [id<'Product'>(0x1001)],
    };
    const created = await call(
      'seller',
      'post',
      '/promotions/seller/promotions',
      session,
      saleBody,
    );
    expect(created.status).toBe(201);
    await call('seller', 'patch', `/promotions/seller/promotions/${PROMOTION}`, session, saleBody);
    await call('seller', 'post', `/promotions/seller/promotions/${PROMOTION}/pause`, session);
    await call('seller', 'post', `/promotions/seller/promotions/${PROMOTION}/resume`, session);
    next = ok({ promotionId: PROMOTION, optedIn: true });
    const opted = await call(
      'seller',
      'put',
      `/promotions/seller/campaigns/${PROMOTION}/opt-in`,
      session,
      {
        optIn: true,
        expectedUpdatedAt: START.toString(),
      },
    );
    expect(calls.at(-1)?.input).toEqual({
      promotionId: PROMOTION,
      optIn: true,
      expectedUpdatedAt: START.toString(),
    });
    expect(opted.body).toEqual({ promotionId: PROMOTION, optedIn: true });
    expect(calls.map((c) => c.name)).toEqual([
      'list-own',
      'list-own',
      'create-own',
      'edit-own',
      'pause-own',
      'resume-own',
      'opt-in',
    ]);
    // What the Exclusive perks forms send for a new perk reaches the use case whole.
    next = ok(OWN_VIEW);
    for (const body of [
      promotionBody({
        name: 'Friends',
        reward: { kind: 'PERCENT', bps: 1000 },
        startsAt: null,
        endsAt: null,
      }),
      cashbackBody({ name: 'Back', bps: 500, capMinor: '400', startsAt: null, endsAt: null }),
    ]) {
      const perk = await call('seller', 'post', '/promotions/seller/promotions', session, body);
      expect(perk.status).toBe(201);
      expect(calls.at(-1)).toEqual({ name: 'create-own', input: body });
    }
    const forged = await call('seller', 'post', '/promotions/seller/promotions', session, {
      ...saleBody,
      ownerSellerId: id<'Seller'>(0x5e2),
    });
    expect(forged.status).toBe(400);
    expect(forged.body).toMatchObject({
      details: { fields: [{ path: 'ownerSellerId', code: 'unknown-field' }] },
    });
  });

  it("answers the seller's super list, its counts, its file, one promotion and the form", async () => {
    await boot();
    const session = seller();
    const row = {
      id: PROMOTION,
      name: 'Sale',
      code: null,
      type: 'SELLER_SALE',
      status: 'ACTIVE',
      pausedBy: null,
      startsAt: START,
      endsAt: null,
      usesCount: 3,
      createdAt: START,
      currency: 'AUD',
      budgetMinor: 1000n,
      spentMinor: 900n,
      budgetUse: { percent: 90, level: 'warning' },
    };
    const paged = { total: 1, page: 1, pageSize: 25, paging: 'pages', hasNext: false };
    next = ok({ view: 'all', items: [row], ...paged });
    const list = await call('seller', 'get', '/promotions/seller/list?view=all', session);
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(calls.at(-1)).toEqual({ name: 'own-list', input: { query: { view: 'all' } } });
    expect(list.body).toEqual({
      view: 'all',
      ...paged,
      items: [
        {
          ...row,
          startsAt: START.toString(),
          createdAt: START.toString(),
          budgetMinor: '1000',
          spentMinor: '900',
        },
      ],
    });

    next = ok({ counts: { all: 1 }, budgetWarnings: 1 });
    const counts = await call('seller', 'get', '/promotions/seller/list/counts?q=a', session);
    expect(counts.body).toEqual({ counts: { all: 1 }, budgetWarnings: 1 });

    next = ok({
      filename: 'discounts-2026-10-25.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: (async function* () {
        yield await Promise.resolve('Discount ID\r\n');
      })(),
    });
    const file = await call('seller', 'get', '/promotions/seller/list/export', session);
    expect(file.text).toBe('Discount ID\r\n');
    expect(file.headers).toMatchObject({
      'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="discounts-2026-10-25.csv"',
    });

    next = ok({ ...OWN_VIEW, displayStatus: 'SCHEDULED' });
    const one = await call('seller', 'get', `/promotions/seller/promotions/${PROMOTION}`, session);
    expect(calls.at(-1)).toEqual({ name: 'own-view', input: { promotionId: PROMOTION } });
    expect(one.body).toMatchObject({
      displayStatus: 'SCHEDULED',
      spentMinor: '900',
      budgetUse: { percent: 0, level: 'ok' },
    });

    const options = {
      currency: 'AUD',
      timeZone: 'Australia/Brisbane',
      sellerMaxDiscountBps: 7000,
      approvalAboveBps: 5000,
      newSeller: true,
      newSellerDays: 30,
      hoursTimeZone: 'Australia/Brisbane',
      activeCount: 2,
      maxActive: 50,
      gifts: false,
    };
    next = ok(options);
    const form = await call('seller', 'get', '/promotions/seller/form-options', session);
    expect(form.body).toEqual(options);

    next = ok({
      currency: 'AUD',
      goods: 10000n,
      discount: 2000n,
      buyerPays: 8000n,
      commissionRateBps: 1500,
      commission: 1091n,
      ...{ commissionTaxRateBps: 1000, commissionTaxIncluded: false, commissionTax: 109n },
      sellerReceives: 6909n,
      taxRateEstimated: true,
      approval: 'NEW_SELLER',
      heldUntilReviewed: false,
    });
    const body = { promotion: { type: 'SELLER_SALE' }, lines: [] };
    const sample = await call('seller', 'post', '/promotions/seller/preview', session, body);
    expect(sample.status).toBe(200);
    expect(calls.at(-1)).toEqual({ name: 'own-preview', input: body });
    expect(sample.body).toMatchObject({
      goodsMinor: '10000',
      commissionTaxRateBps: 1000,
      commissionTaxIncluded: false,
      commissionTaxMinor: '109',
      sellerReceivesMinor: '6909',
      approval: 'NEW_SELLER',
    });
    const forged = await call('seller', 'post', '/promotions/seller/preview', session, {
      ...body,
      sellerId: SELLER,
    });
    expect(forged.status).toBe(400);
    const unsigned = await call(
      'seller',
      'post',
      '/promotions/seller/preview',
      { cookie: session.cookie },
      body,
    );
    expect(unsigned.status).toBe(403);

    // An admin's session is nobody on the seller's routes.
    actors = [];
    next = err({ code: 'access.denied' });
    const denied = await call('seller', 'get', '/promotions/seller/list', admin());
    expect(denied.status).toBe(403);
    expect(actors).toEqual(['anonymous']);
    next = err({ code: 'promotions.not-found' });
    const gone = await call('seller', 'get', `/promotions/seller/promotions/${PROMOTION}`, session);
    expect(gone.status).toBe(404);
  });

  describe('seller campaigns and payout preview', () => {
    const CAMPAIGN = {
      id: PROMOTION,
      name: 'Spring',
      startsAt: START,
      endsAt: null,
      started: false,
      testMode: false,
      reward: { kind: 'PERCENT', bps: 1000 },
      platformShareBps: 5000,
      hours: null,
      sellerPaysBps: 500,
      platformPaysBps: 500,
      minSpendMinor: null,
      capMinor: 2500n,
      maxPerOrderMinor: null,
      combinable: true,
      currency: 'AUD',
      updatedAt: START,
      optedIn: false,
      optedInAt: null,
      leftAt: START,
      eligible: { scope: 'LISTED', count: 2, productIds: [PROMOTION], groupIds: [] },
    };
    const PREVIEW = {
      currency: 'AUD',
      price: 10000n,
      discount: 1000n,
      sellerFunded: 500n,
      platformFunded: 500n,
      shopperPays: 9000n,
      commissionRateBps: 1000,
      commissionBase: 8636n,
      taxRateBps: 1000,
      taxRateEstimated: true,
      commission: 864n,
      ...{ commissionTaxRateBps: 1000, commissionTaxIncluded: false, commissionTax: 86n },
      sellerGets: 7772n,
      sellerReceives: 8636n,
      sellerReceivesWithout: 9091n,
      wasPrice: null,
    };

    it('splits the campaigns into joined and available, with digit-string amounts and no-store', async () => {
      await boot();
      next = ok([CAMPAIGN, { ...CAMPAIGN, optedIn: true, optedInAt: START, minSpendMinor: 5000n }]);
      const listed = await call('seller', 'get', '/promotions/seller/campaigns', seller());
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toContain('no-store');
      const body = listed.body as { joined: object[]; available: object[] };
      expect(body.available).toHaveLength(1);
      expect(body.joined).toHaveLength(1);
      expect(body.joined[0]).toMatchObject({ optedIn: true, minSpendMinor: '5000' });
      expect(body.available[0]).toMatchObject({
        id: PROMOTION,
        sellerPaysBps: 500,
        capMinor: '2500',
        maxPerOrderMinor: null,
        combinable: true,
        updatedAt: START.toString(),
        leftAt: START.toString(),
        eligible: { scope: 'LISTED', count: 2, productIds: [PROMOTION], groupIds: [] },
      });
      expect(body.available[0]).not.toHaveProperty('budgetMinor');
      expect(calls.map((c) => c.name)).toEqual(['list-campaigns']);
    });

    it('refuses an unknown query key and a non-seller session on the campaigns route', async () => {
      await boot();
      next = ok([]);
      const stray = await call('seller', 'get', '/promotions/seller/campaigns?x=1', seller());
      expect(stray.status).toBe(400);
      await call('seller', 'get', '/promotions/seller/campaigns', admin());
      expect(actors).toEqual(['anonymous']);
    });

    it('answers the payout preview with digit strings and turns discountBps into a number', async () => {
      await boot();
      next = ok(PREVIEW);
      const answer = await call(
        'seller',
        'get',
        '/promotions/seller/payout-preview?priceMinor=10000&discountBps=1000',
        seller(),
      );
      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toContain('no-store');
      expect(answer.body).toEqual({
        currency: 'AUD',
        priceMinor: '10000',
        discountMinor: '1000',
        sellerFundedMinor: '500',
        platformFundedMinor: '500',
        shopperPaysMinor: '9000',
        commissionRateBps: 1000,
        commissionBaseMinor: '8636',
        commissionMinor: '864',
        commissionTaxRateBps: 1000,
        commissionTaxIncluded: false,
        commissionTaxMinor: '86',
        sellerGetsMinor: '7772',
        sellerReceivesMinor: '8636',
        sellerReceivesWithoutMinor: '9091',
        taxRateBps: 1000,
        taxRateEstimated: true,
        wasPrice: null,
      });
      expect(calls[0]).toEqual({
        name: 'preview-payout',
        input: { priceMinor: '10000', discountBps: 1000 },
      });
    });

    it('refuses unknown keys and a non-seller session on the preview route, and hands a repeated key on as an array', async () => {
      await boot();
      next = ok(PREVIEW);
      const path = '/promotions/seller/payout-preview';
      expect((await call('seller', 'get', `${path}?priceMinor=1&x=1`, seller())).status).toBe(400);
      // The tax rate is read on the server, never taken from the request.
      expect(
        (await call('seller', 'get', `${path}?priceMinor=1&taxRateBps=0`, seller())).status,
      ).toBe(400);
      expect(calls).toEqual([]);
      // A repeated key is not text: the use case refuses it (its own spec), the route does not coerce it.
      await call('seller', 'get', `${path}?priceMinor=1&priceMinor=2`, seller());
      expect(calls[0]?.input).toEqual({ priceMinor: ['1', '2'] });
      await call('seller', 'get', `${path}?priceMinor=1`, customer());
      expect(actors).toEqual(['seller', 'anonymous']);
    });

    it('maps the refusals of both routes to their statuses', async () => {
      await boot();
      const session = seller();
      for (const [refusal, status] of [
        ['promotions.disabled', 404],
        ['promotions.not-found', 404],
        ['promotions.unavailable', 503],
        ['access.denied', 403],
      ] as const) {
        next = err({ code: refusal });
        expect((await call('seller', 'get', '/promotions/seller/campaigns', session)).status).toBe(
          status,
        );
        expect(
          (await call('seller', 'get', '/promotions/seller/payout-preview?priceMinor=1', session))
            .status,
        ).toBe(status);
      }
    });
  });

  it('does not expose the system quote or the was-price check over HTTP', async () => {
    await boot();
    for (const path of ['/promotions/quote', '/promotions/seller/quote', '/promotions/was-price']) {
      const answer = await http().post(path).set({ 'x-market-id': code }).send({});
      expect(answer.status).toBe(404);
    }
  });
});
