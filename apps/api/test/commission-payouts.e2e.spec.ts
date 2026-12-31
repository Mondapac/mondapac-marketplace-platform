import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CancelSellerRate } from '../src/modules/commission-payouts/application/use-cases/cancel-seller-rate.use-case';
import { PreviewSellerRate } from '../src/modules/commission-payouts/application/use-cases/preview-seller-rate.use-case';
import { ScheduleSellerRate } from '../src/modules/commission-payouts/application/use-cases/schedule-seller-rate.use-case';
import { CancelSellerSetting } from '../src/modules/commission-payouts/application/use-cases/cancel-seller-setting.use-case';
import { PreviewSellerSetting } from '../src/modules/commission-payouts/application/use-cases/preview-seller-setting.use-case';
import { ListSellerPayoutHolds } from '../src/modules/commission-payouts/application/use-cases/list-seller-payout-holds.use-case';
import { ApprovePayout } from '../src/modules/commission-payouts/application/use-cases/approve-payout.use-case';
import { ListOwnPayoutHolds } from '../src/modules/commission-payouts/application/use-cases/list-own-payout-holds.use-case';
import { ExportHeldMoney } from '../src/modules/commission-payouts/application/use-cases/export-held-money.use-case';
import { ListHeldMoney } from '../src/modules/commission-payouts/application/use-cases/list-held-money.use-case';
import { ExportOwnPayouts } from '../src/modules/commission-payouts/application/use-cases/export-own-payouts.use-case';
import { ListPayoutOrders } from '../src/modules/commission-payouts/application/use-cases/list-payout-orders.use-case';
import { ExportPayoutOrders } from '../src/modules/commission-payouts/application/use-cases/export-payout-orders.use-case';
import { ExportPayoutStatement } from '../src/modules/commission-payouts/application/use-cases/export-payout-statement.use-case';
import { ViewCommissionInvoice } from '../src/modules/commission-payouts/application/use-cases/view-commission-invoice.use-case';
import { ViewOwnCommissionInvoice } from '../src/modules/commission-payouts/application/use-cases/view-own-commission-invoice.use-case';
import { ViewOwnPayout } from '../src/modules/commission-payouts/application/use-cases/view-own-payout.use-case';
import { ListOwnPayoutOrders } from '../src/modules/commission-payouts/application/use-cases/list-own-payout-orders.use-case';
import { ExportOwnPayoutOrders } from '../src/modules/commission-payouts/application/use-cases/export-own-payout-orders.use-case';
import { ExportOwnPayoutStatement } from '../src/modules/commission-payouts/application/use-cases/export-own-payout-statement.use-case';
import { ListOwnPayouts } from '../src/modules/commission-payouts/application/use-cases/list-own-payouts.use-case';
import { ListPayouts } from '../src/modules/commission-payouts/application/use-cases/list-payouts.use-case';
import { ExportPayouts } from '../src/modules/commission-payouts/application/use-cases/export-payouts.use-case';
import { ViewNextPayout } from '../src/modules/commission-payouts/application/use-cases/view-next-payout.use-case';
import { ViewOpenDisputes } from '../src/modules/commission-payouts/application/use-cases/view-open-disputes.use-case';
import { ViewOwedToSellers } from '../src/modules/commission-payouts/application/use-cases/view-owed-to-sellers.use-case';
import { ViewPayoutFunding } from '../src/modules/commission-payouts/application/use-cases/view-payout-funding.use-case';
import { ViewPayout } from '../src/modules/commission-payouts/application/use-cases/view-payout.use-case';
import { PlacePayoutHold } from '../src/modules/commission-payouts/application/use-cases/place-payout-hold.use-case';
import { ReleasePayoutHold } from '../src/modules/commission-payouts/application/use-cases/release-payout-hold.use-case';
import { ScheduleSellerSetting } from '../src/modules/commission-payouts/application/use-cases/schedule-seller-setting.use-case';
import { ViewSellerPayoutTerms } from '../src/modules/commission-payouts/application/use-cases/view-seller-payout-terms.use-case';
import { COMMISSION_PAYOUTS_STEP_UP_ACTIONS } from '../src/modules/commission-payouts/contracts/step-up';
import {
  COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE,
  COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW,
  COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_RATE_EDIT,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE,
  COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_APPROVE,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE,
  COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT,
  COMMISSION_PAYOUTS_PAYOUT_TERMS_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
} from '../src/modules/commission-payouts/contracts/permissions';
import { CancelMarketCommission } from '../src/modules/commission-payouts/application/use-cases/cancel-market-commission.use-case';
import { PreviewMarketCommission } from '../src/modules/commission-payouts/application/use-cases/preview-market-commission.use-case';
import { ScheduleMarketCommission } from '../src/modules/commission-payouts/application/use-cases/schedule-market-commission.use-case';
import { CancelCategoryDifference } from '../src/modules/commission-payouts/application/use-cases/cancel-category-difference.use-case';
import { PreviewCategoryDifference } from '../src/modules/commission-payouts/application/use-cases/preview-category-difference.use-case';
import { ScheduleCategoryDifference } from '../src/modules/commission-payouts/application/use-cases/schedule-category-difference.use-case';
import { ViewCategoryDifferences } from '../src/modules/commission-payouts/application/use-cases/view-category-differences.use-case';
import { ViewMarketCommission } from '../src/modules/commission-payouts/application/use-cases/view-market-commission.use-case';
import { ViewCommissionRate } from '../src/modules/commission-payouts/application/use-cases/view-commission-rate.use-case';
import { ViewOwnExclusiveCommission } from '../src/modules/commission-payouts/application/use-cases/view-own-exclusive-commission.use-case';
import { ViewOwnLedger } from '../src/modules/commission-payouts/application/use-cases/view-own-ledger.use-case';
import { ViewMarketLedger } from '../src/modules/commission-payouts/application/use-cases/view-market-ledger.use-case';
import { ExportMarketLedger } from '../src/modules/commission-payouts/application/use-cases/export-market-ledger.use-case';
import { ViewSellerLedger } from '../src/modules/commission-payouts/application/use-cases/view-seller-ledger.use-case';
import { ExportSellerLedger } from '../src/modules/commission-payouts/application/use-cases/export-seller-ledger.use-case';
import { ExportSellerPayoutHolds } from '../src/modules/commission-payouts/application/use-cases/export-seller-payout-holds.use-case';
import { COMMISSION_PAYOUTS_STATUS } from '../src/modules/commission-payouts/presentation/http-answers';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AUTHENTICATOR, type Authenticator } from '../src/platform/authz/authenticator';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The commission rate routes (admin) and the ledger routes (admin and seller) over HTTP: the real
// guards and controllers; the use cases are stubs, so this proves the session, the panel
// population, CSRF, the closed bodies, the status of each refusal, the answer shape and
// `no-store`. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const ledger = (currency: string) => ({
  sellerId: SELLER,
  currency,
  totals: {
    sales: 1435n,
    shipping: 500n,
    commission: 196n,
    refundedSales: 300n,
    refundedShipping: 50n,
    refundedCommission: 45n,
    disputeDebits: 0n,
    disputeReinstated: 0n,
    sellerCashback: 0n,
    commissionTax: 0n,
    refundedCommissionTax: 0n,
    sellerPoints: 0n,
    sellerPointsTax: 0n,
    balance: 1434n,
  },
  entries: [
    {
      entryId: id<'LedgerEntry'>(0xd001),
      orderId: id<'Order'>(0xc021),
      sellerOrderId: id<'SellerOrder'>(0xc020),
      orderLineId: id<'OrderLine'>(0xc030),
      kind: 'commission',
      direction: 'debit',
      amount: 150n,
      rateBps: 1500,
      rewardAmount: 50n,
      baseAmount: 1000n,
      sourceId: null,
      occurredAt: START,
      recordedAt: START,
      actions: ['open-order'],
    },
  ],
  nextCursor: null,
  total: null,
  page: null,
  pageSize: 10,
});

it('maps every refusal code of the commission-payouts routes to its exact status', () => {
  expect(COMMISSION_PAYOUTS_STATUS).toEqual({
    'validation.failed': 400,
    'commission-payouts.seller-not-found': 404,
    'commission-payouts.commission-invoice-not-found': 404,
    'commission-payouts.rate-unavailable': 503,
    'commission-payouts.seller-changes-pending': 409,
    'commission-payouts.category-not-found': 404,
    'commission-payouts.category-change-pending': 409,
    'commission-payouts.terms-unavailable': 503,
    'commission-payouts.version-conflict': 409,
    'commission-payouts.seller-order-not-found': 404,
    'commission-payouts.hold-not-found': 404,
    'commission-payouts.ledger-entry-not-found': 404,
    'commission-payouts.held-money-row-not-found': 404,
    'commission-payouts.hold-already-released': 409,
    'commission-payouts.dispute-not-found': 404,
    'commission-payouts.dispute.not-decidable': 409,
    'commission-payouts.dispute.already-decided': 409,
    'commission-payouts.dispute.amount-out-of-range': 400,
    'commission-payouts.unavailable': 503,
    'commission-payouts.market-commission-not-found': 404,
    'commission-payouts.market-commission-pending': 409,
    'commission-payouts.market-commission-started': 409,
    'commission-payouts.seller-setting-not-found': 404,
    'commission-payouts.seller-setting-pending': 409,
    'commission-payouts.seller-setting-started': 409,
    'commission-payouts.market-change-pending': 409,
    'commission-payouts.payout-not-found': 404,
    'commission-payouts.payout-order-not-found': 404,
    'commission-payouts.payout.not-awaiting-approval': 409,
    'commission-payouts.payout.amount-changed': 409,
    'commission-payouts.payout.above-limit-reason-required': 409,
    'commission-payouts.payout.above-limit-not-allowed': 403,
    'commission-payouts.payout.account-not-ready': 409,
    'commission-payouts.search-unavailable': 503,
    'commission-payouts.money-difference-not-found': 404,
    'commission-payouts.money-difference.not-open': 409,
    'batch.too-large': 413,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    // The work on a dispute case (accounting PR 3.1).
    'commission-payouts.customer-erased': 409,
    'commission-payouts.dispute.closed': 409,
    'commission-payouts.dispute.owner-not-allowed': 409,
    'commission-payouts.dispute.reminded-recently': 409,
    'commission-payouts.dispute.reminder-not-needed': 409,
    'request.throttled': 429,
  });
});

it('asks an admin for the ledger key too before it shows what each order gave a payout', () => {
  for (const useCase of [ListPayoutOrders, ExportPayoutOrders, ExportPayoutStatement]) {
    expect(useCase.access.rule).toEqual({
      kind: 'permissions',
      allOf: ['commission-payouts.payout.view', 'commission-payouts.settlement.view'],
    });
  }
});

it('declares the payout terms view as unprotected and every change (the commission rate included) as protected, each with an admin step-up action', () => {
  // The use-case gate only checks that the admin holds the key. The fresh second factor (and the
  // refusal of an acting-as session) is the route's `@RequiresStepUp` guard (H-1); the routes are
  // exercised below, one by one.
  expect(
    [
      COMMISSION_PAYOUTS_RATE_EDIT,
      COMMISSION_PAYOUTS_PAYOUT_TERMS_VIEW,
      COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT,
      COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE,
      COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE,
      COMMISSION_PAYOUTS_DISPUTE_VIEW,
      COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE,
      COMMISSION_PAYOUTS_PAYOUT_VIEW,
      COMMISSION_PAYOUTS_PAYOUT_APPROVE,
      COMMISSION_PAYOUTS_MARKET_COMMISSION_VIEW,
      COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE,
      COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
      COMMISSION_PAYOUTS_MONEY_CHECK_CLOSE,
    ].map((p) => [p.key, p.scope, p.protected]),
  ).toEqual([
    ['commission-payouts.commission-rate.edit', 'platform', true],
    ['commission-payouts.payout-terms.view', 'platform', false],
    ['commission-payouts.payout-terms.edit', 'platform', true],
    ['commission-payouts.payout-hold.place', 'platform', true],
    ['commission-payouts.payout-hold.release', 'platform', true],
    ['commission-payouts.dispute.view', 'platform', false],
    ['commission-payouts.dispute.attribute', 'platform', true],
    ['commission-payouts.payout.view', 'platform', false],
    ['commission-payouts.payout.approve', 'platform', true],
    ['commission-payouts.market-commission.view', 'platform', false],
    ['commission-payouts.market-commission.manage', 'platform', true],
    ['commission-payouts.money-check.view', 'platform', false],
    ['commission-payouts.money-check.close', 'platform', true],
  ]);
  expect(COMMISSION_PAYOUTS_STEP_UP_ACTIONS).toEqual([
    {
      key: 'commission-payouts.commission-rate.edit',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      // The code is given for one change of one seller, or for the change to cancel.
      subjectBound: true,
    },
    {
      key: 'commission-payouts.payout-terms.edit',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      // The code is given for one seller, one change with its start, or the change to cancel.
      subjectBound: true,
    },
    {
      key: 'commission-payouts.payout-hold.place',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
    },
    {
      key: 'commission-payouts.payout-hold.release',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
    },
    {
      key: 'commission-payouts.dispute.attribute',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
    },
    {
      key: 'commission-payouts.money-check.close',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      // The code is given for one difference.
      subjectBound: true,
    },
    {
      key: 'commission-payouts.payout.approve',
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      // The code is given for one payout, one amount and one reason.
      subjectBound: true,
    },
    // The code is given for one change with its start, or for the change to cancel.
    ...['schedule', 'cancel'].map((action) => ({
      key: `commission-payouts.market-commission.${action}`,
      defaultRequired: true,
      locked: true,
      audience: 'admin',
      subjectBound: true,
    })),
  ]);
});

describe.each(TEST_MARKETS)('commission and ledger over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  let actors: string[];
  const stub = (name: string) => ({
    execute: (context: { actor: unknown }, input: unknown) => {
      actors.push(
        typeof context.actor === 'string'
          ? context.actor
          : (context.actor as { kind: string }).kind,
      );
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  async function boot() {
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(ViewCommissionRate)
          .useValue(stub('view-rate'))
          .overrideProvider(PreviewSellerRate)
          .useValue(stub('preview-rate'))
          .overrideProvider(ScheduleSellerRate)
          .useValue(stub('schedule-rate'))
          .overrideProvider(CancelSellerRate)
          .useValue(stub('cancel-rate'))
          .overrideProvider(ViewMarketLedger)
          .useValue(stub('market-ledger'))
          .overrideProvider(ExportMarketLedger)
          .useValue(stub('export-market-ledger'))
          .overrideProvider(ViewSellerLedger)
          .useValue(stub('seller-ledger'))
          .overrideProvider(ViewOwnLedger)
          .useValue(stub('own-ledger'))
          .overrideProvider(ViewOwnExclusiveCommission)
          .useValue(stub('own-exclusive-commission'))
          .overrideProvider(ViewSellerPayoutTerms)
          .useValue(stub('view-terms'))
          .overrideProvider(PreviewSellerSetting)
          .useValue(stub('preview-terms'))
          .overrideProvider(ScheduleSellerSetting)
          .useValue(stub('schedule-terms'))
          .overrideProvider(CancelSellerSetting)
          .useValue(stub('cancel-terms'))
          .overrideProvider(ListSellerPayoutHolds)
          .useValue(stub('list-holds'))
          .overrideProvider(PlacePayoutHold)
          .useValue(stub('place-hold'))
          .overrideProvider(ReleasePayoutHold)
          .useValue(stub('release-hold'))
          .overrideProvider(ListPayouts)
          .useValue(stub('list-payouts'))
          .overrideProvider(ExportPayouts)
          .useValue(stub('export-payouts'))
          .overrideProvider(ExportSellerLedger)
          .useValue(stub('export-seller-ledger'))
          .overrideProvider(ExportSellerPayoutHolds)
          .useValue(stub('export-seller-holds'))
          .overrideProvider(ViewPayoutFunding)
          .useValue(stub('payout-funding'))
          .overrideProvider(CancelCategoryDifference)
          .useValue(stub('cancel-category-difference'))
          .overrideProvider(PreviewCategoryDifference)
          .useValue(stub('preview-category-difference'))
          .overrideProvider(ScheduleCategoryDifference)
          .useValue(stub('schedule-category-difference'))
          .overrideProvider(ViewCategoryDifferences)
          .useValue(stub('view-category-differences'))
          .overrideProvider(ViewOwedToSellers)
          .useValue(stub('owed-to-sellers'))
          .overrideProvider(ViewOpenDisputes)
          .useValue(stub('open-disputes'))
          .overrideProvider(ViewMarketCommission)
          .useValue(stub('view-market-commission'))
          .overrideProvider(PreviewMarketCommission)
          .useValue(stub('preview-market-commission'))
          .overrideProvider(ScheduleMarketCommission)
          .useValue(stub('schedule-market-commission'))
          .overrideProvider(CancelMarketCommission)
          .useValue(stub('cancel-market-commission'))
          .overrideProvider(ViewPayout)
          .useValue(stub('view-payout'))
          .overrideProvider(ApprovePayout)
          .useValue(stub('approve-payout'))
          .overrideProvider(ViewNextPayout)
          .useValue(stub('next-payout'))
          .overrideProvider(ListOwnPayouts)
          .useValue(stub('own-payouts'))
          .overrideProvider(ExportOwnPayouts)
          .useValue(stub('export-own-payouts'))
          .overrideProvider(ListPayoutOrders)
          .useValue(stub('payout-orders'))
          .overrideProvider(ExportPayoutOrders)
          .useValue(stub('export-payout-orders'))
          .overrideProvider(ExportPayoutStatement)
          .useValue(stub('payout-statement'))
          .overrideProvider(ViewCommissionInvoice)
          .useValue(stub('commission-invoice'))
          .overrideProvider(ViewOwnCommissionInvoice)
          .useValue(stub('own-commission-invoice'))
          .overrideProvider(ViewOwnPayout)
          .useValue(stub('own-payout'))
          .overrideProvider(ListOwnPayoutOrders)
          .useValue(stub('own-payout-orders'))
          .overrideProvider(ExportOwnPayoutOrders)
          .useValue(stub('export-own-payout-orders'))
          .overrideProvider(ExportOwnPayoutStatement)
          .useValue(stub('own-payout-statement'))
          .overrideProvider(ListOwnPayoutHolds)
          .useValue(stub('own-payout-holds'))
          .overrideProvider(ListHeldMoney)
          .useValue(stub('held-money'))
          .overrideProvider(ExportHeldMoney)
          .useValue(stub('export-held-money')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'cp-seed-0001'), {});
    const ownerRole = [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!.id;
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
    for (const [accountId, population, label] of [
      [OWNER, 'seller', 'owner'],
      [ADMIN, 'admin', 'admin'],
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
    fakes.factors.set(ADMIN, {
      id: id<'SecondFactor'>(0xf301),
      marketId,
      accountId: ADMIN,
      state: 'active',
      secretCiphertext: 'sealed',
      pendingSecretCiphertext: null,
      lastAcceptedStep: null,
      activatedAt: START,
      lockedAt: null,
      createdAt: START,
      recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
        position: index + 1,
        codeHash: new Uint8Array(32).fill(index + 1),
        usedAt: null,
      })),
      version: 1,
    });
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe001),
      marketId,
      accountId: OWNER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }

  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? OWNER : ADMIN,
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
  const prove = (action: string) =>
    fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf102)}|${action}`, clock.now());
  const proveAll = () =>
    [
      'commission-payouts.commission-rate.edit',
      'commission-payouts.payout-hold.place',
      'commission-payouts.payout-hold.release',
      'commission-payouts.payout.approve',
    ].forEach(prove);
  const seller = () => sessionOf('seller', 1);
  const admin = () => sessionOf('admin', 2);

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
    population: 'seller' | 'admin',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };
  const RATE = `/commission-payouts/admin/sellers/${SELLER}/commission-rate`;
  const LEDGER = `/commission-payouts/admin/sellers/${SELLER}/ledger`;
  const OWN = '/commission-payouts/seller/ledger';
  const PAYOUT = id<'Payout'>(0xc900);
  const REQUEST = id<'SystemRequest'>(0x5e07);
  const PAYOUTS = '/commission-payouts/admin/payouts';
  const APPROVE = `${PAYOUTS}/${PAYOUT}/approve`;
  const RATE_VERSION = id<'SellerSettingVersion'>(0xa702);
  const CANCEL_RATE = `${RATE}/versions/${RATE_VERSION}/cancel`;
  const rateChange = { number: 1200, startsOn: '2026-12-20', followsId: null };
  const reason = 'Agreed with the seller';
  const rateSetting = {
    setting: 'commission-rate',
    own: 1200,
    market: 1500,
    since: START,
    versionId: RATE_VERSION,
    next: null,
    marketNext: null,
  };
  const rate = {
    sellerId: SELLER,
    now: START,
    currency,
    timeZone: 'Australia/Brisbane',
    rateBps: 1200,
    source: 'seller',
    marketRateBps: 1500,
    exclusive: { rateBps: 600, reductionBps: 5000, floorBps: 300, months: 12 },
    setting: { ...rateSetting, range: { min: 0, max: 3000 } },
    versions: [],
  };

  const money = (amountMinor: bigint) => ({ amountMinor, currency });
  const row = {
    payoutId: PAYOUT,
    sellerId: SELLER,
    storeName: 'Store',
    state: 'awaiting-approval',
    gross: money(12500n),
    netted: money(0n),
    transfer: money(12500n),
    approvalMode: 'MANUAL',
    approvalReason: 'first-payout',
    slotAt: START,
    outcomeCode: null,
    createdAt: START,
    stateChangedAt: START,
    split: null,
  };
  const approved = {
    payoutId: PAYOUT,
    state: 'approved',
    transfer: money(12500n),
    approvedBy: ADMIN,
    approvedAt: START,
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    actors = [];
    next = ok(rate);
  });
  afterAll(() => apps.close());

  it("reads a seller's rate, no-store, and to a seller session as to no one", async () => {
    await boot();
    const read = await call('get', 'admin', RATE, admin());
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    const at = START.toString();
    const shown: Partial<typeof rate> = { ...rate };
    delete shown.currency;
    expect(read.body).toEqual({
      ...shown,
      now: at,
      setting: { ...rateSetting, min: 0, max: 3000, since: at },
    });
    await call('get', 'admin', RATE, seller());
    expect(actors).toEqual(['authenticated', 'anonymous']);
  });

  it("previews, schedules and cancels a change of a seller's rate, the ids from the path", async () => {
    await boot();
    const session = admin();
    next = ok({
      ...{ sellerId: SELLER, setting: 'commission-rate', before: null, after: 1200 },
      steps: [{ startsAt: START, before: 1500, after: 1200 }],
      ...{ direction: 'better', noticeHours: 72, startsAt: START, earliestDay: '2026-11-14' },
      ...{ tooEarly: true, atOnce: false, subject: 'schedule:commission-rate:ab' },
      ...{ currency, timeZone: 'Australia/Brisbane' },
    });
    const preview = await call('post', 'admin', `${RATE}/preview`, session, rateChange);
    expect(preview.status).toBe(200);
    expect(preview.body).toMatchObject({
      ...{ setting: 'commission-rate', before: null, after: 1200, noticeHours: 72 },
      subject: 'schedule:commission-rate:ab',
    });
    next = ok({ id: RATE_VERSION, request: { id: REQUEST, number: 7 } });
    const scheduled = await call('post', 'admin', `${RATE}/versions`, session, {
      ...rateChange,
      reason,
    });
    expect(scheduled.status).toBe(201);
    expect(scheduled.body).toEqual({ id: RATE_VERSION, request: { id: REQUEST, number: 7 } });
    next = ok({ id: RATE_VERSION });
    const cancelled = await call('post', 'admin', CANCEL_RATE, session, { reason });
    expect([cancelled.status, cancelled.body]).toEqual([200, { id: RATE_VERSION }]);
    expect(calls).toEqual([
      { name: 'preview-rate', input: { ...rateChange, sellerId: SELLER } },
      { name: 'schedule-rate', input: { ...rateChange, reason, sellerId: SELLER } },
      { name: 'cancel-rate', input: { reason, sellerId: SELLER, versionId: RATE_VERSION } },
    ]);
  });

  it('has no way left to change a rate at once', async () => {
    await boot();
    const session = admin();
    proveAll();
    expect((await call('put', 'admin', RATE, session, { rateBps: 1200, note: 'x' })).status).toBe(
      404,
    );
    expect((await call('delete', 'admin', RATE, session)).status).toBe(404);
    expect(calls).toEqual([]);
  });

  it('refuses a rate write without CSRF, with a stray field and not as JSON', async () => {
    await boot();
    const session = admin();
    proveAll();
    for (const [path, body] of [
      [`${RATE}/preview`, rateChange],
      [`${RATE}/versions`, { ...rateChange, reason }],
      [CANCEL_RATE, { reason }],
    ] as const) {
      expect((await call('post', 'admin', path, { cookie: session.cookie }, body)).status).toBe(
        403,
      );
      // The setting is the route's, never the body's.
      const extra = await call('post', 'admin', path, session, { ...body, setting: 'payout-days' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'setting', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
    }
    expect(calls).toEqual([]);
  });

  it('maps the refusals of the rate routes', async () => {
    await boot();
    const session = admin();
    const schedule = () =>
      call('post', 'admin', `${RATE}/versions`, session, { ...rateChange, reason });
    const cancel = () => call('post', 'admin', CANCEL_RATE, session, { reason });
    next = err({ code: 'validation.failed', fields: [{ path: 'number', code: 'range' }] });
    const invalid = await schedule();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'number', code: 'range' }] },
    });
    const cases: [string, number, () => ReturnType<typeof call>][] = [
      ['commission-payouts.version-conflict', 409, schedule],
      ['commission-payouts.seller-setting-pending', 409, schedule],
      ['commission-payouts.market-change-pending', 409, schedule],
      ['commission-payouts.seller-not-found', 404, schedule],
      ['second-factor.required', 403, schedule],
      ['access.denied', 403, schedule],
      ['commission-payouts.unavailable', 503, schedule],
      ['commission-payouts.seller-setting-not-found', 404, cancel],
      ['commission-payouts.seller-setting-started', 409, cancel],
      ['commission-payouts.rate-unavailable', 503, () => call('get', 'admin', RATE, session)],
    ];
    for (const [refusal, status, run] of cases) {
      next = err({ code: refusal });
      const response = await run();
      expect([refusal, response.status]).toEqual([refusal, status]);
    }
  });

  it('serves the ledger to an admin and to the seller, with money as strings', async () => {
    await boot();
    next = ok(ledger(currency));

    const byAdmin = await call('get', 'admin', `${LEDGER}?limit=10&cursor=abc`, admin());
    expect(byAdmin.status).toBe(200);
    expect(byAdmin.headers['cache-control']).toBe('no-store');
    expect(byAdmin.body).toMatchObject({
      entries: [{ amount: '150', actions: ['open-order'] }],
      total: null,
      page: null,
      pageSize: 10,
      nextCursor: null,
    });
    const own = await call('get', 'seller', OWN, seller());
    expect(own.status).toBe(200);
    expect(own.body).toEqual({
      sellerId: SELLER,
      currency,
      totals: {
        sales: '1435',
        shipping: '500',
        commission: '196',
        refundedSales: '300',
        refundedShipping: '50',
        refundedCommission: '45',
        disputeDebits: '0',
        disputeReinstated: '0',
        sellerCashback: '0',
        commissionTax: '0',
        refundedCommissionTax: '0',
        sellerPoints: '0',
        sellerPointsTax: '0',
        balance: '1434',
      },
      entries: [
        {
          entryId: id<'LedgerEntry'>(0xd001),
          orderId: id<'Order'>(0xc021),
          sellerOrderId: id<'SellerOrder'>(0xc020),
          orderLineId: id<'OrderLine'>(0xc030),
          kind: 'commission',
          direction: 'debit',
          amount: '150',
          rateBps: 1500,
          baseAmount: '1000',
          rewardAmount: '50',
          sourceId: null,
          occurredAt: START.toString(),
          recordedAt: START.toString(),
        },
      ],
      nextCursor: null,
    });
    expect(calls).toEqual([
      { name: 'seller-ledger', input: { sellerId: SELLER, cursor: 'abc', limit: 10 } },
      { name: 'own-ledger', input: { cursor: undefined, limit: undefined } },
    ]);
  });

  it('serves the seller its exclusive-customer commission and savings, with money as strings', async () => {
    await boot();
    const months = Array.from({ length: 12 }, (_, index) => ({
      month: `2026-${String(index + 1).padStart(2, '0')}`,
      saved: index === 11 ? [{ amount: 75n, currency }] : [],
    }));
    next = ok({
      rule: { standardRateBps: 1500, exclusiveRateBps: 750, months: 12 },
      zone: 'Australia/Brisbane',
      months,
    });
    const own = await call(
      'get',
      'seller',
      '/commission-payouts/seller/exclusive-commission',
      seller(),
    );
    expect(own.status).toBe(200);
    expect(own.headers['cache-control']).toBe('no-store');
    expect(own.body).toEqual({
      rule: { standardRateBps: 1500, exclusiveRateBps: 750, months: 12 },
      zone: 'Australia/Brisbane',
      months: months.map((m) => ({
        month: m.month,
        saved: m.saved.map((s) => ({ amount: s.amount.toString(), currency })),
      })),
      thisMonth: [{ amount: '75', currency }],
    });
    expect(calls).toEqual([{ name: 'own-exclusive-commission', input: {} }]);

    next = ok({ rule: null, zone: 'Australia/Brisbane', months: [] });
    const none = await call(
      'get',
      'seller',
      '/commission-payouts/seller/exclusive-commission',
      seller(),
    );
    expect(none.body).toEqual({
      rule: null,
      zone: 'Australia/Brisbane',
      months: [],
      thisMonth: [],
    });

    next = err({ code: 'commission-payouts.rate-unavailable' });
    const down = await call(
      'get',
      'seller',
      '/commission-payouts/seller/exclusive-commission',
      seller(),
    );
    expect(down.status).toBe(503);
    // An admin session on the seller route is not signed in there.
    next = err({ code: 'access.denied' });
    const byAdmin = await call(
      'get',
      'seller',
      '/commission-payouts/seller/exclusive-commission',
      admin(),
    );
    expect(byAdmin.status).toBe(403);
    expect(actors.at(-1)).toBe('anonymous');
  });

  it('passes the seller page list queries through and streams their exports', async () => {
    await boot();
    const session = admin();
    const HOLD_LIST = `/commission-payouts/admin/sellers/${SELLER}/payout-holds`;
    next = ok(ledger(currency));
    await call('get', 'admin', `${LEDGER}?side=debit&q=x&page=2&pageSize=25&sort=amount`, session);
    next = ok({
      holds: [],
      counts: { active: 0, released: 0 },
      total: 0,
      page: 1,
      pageSize: 100,
      nextCursor: null,
    });
    await call('get', 'admin', `${HOLD_LIST}?status=active&scope=order`, session);
    const chunks = ['\uFEFFRecorded\r\n', 'row\r\n'];
    next = ok({
      filename: 'seller-ledger-2026-11-02.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks,
    });
    const file = await call('get', 'admin', `${LEDGER}/export?kind=sale&format=csv`, session);
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="seller-ledger-2026-11-02.csv"',
    );
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.text).toContain('row');
    next = err({ code: 'batch.too-large', max: 10000, total: 10001 });
    const big = await call('get', 'admin', `${HOLD_LIST}/export`, session);
    expect(big.status).toBe(413);
    expect(big.body).toEqual({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 10001 },
    });
    next = err({ code: 'commission-payouts.ledger-entry-not-found' });
    expect((await call('get', 'admin', `${LEDGER}/export?ids=x`, session)).status).toBe(404);
    expect(calls).toEqual([
      {
        name: 'seller-ledger',
        input: { side: 'debit', q: 'x', page: 2, pageSize: 25, sort: 'amount', sellerId: SELLER },
      },
      { name: 'list-holds', input: { status: 'active', scope: 'order', sellerId: SELLER } },
      { name: 'export-seller-ledger', input: { kind: 'sale', format: 'csv', sellerId: SELLER } },
      { name: 'export-seller-holds', input: { sellerId: SELLER } },
      { name: 'export-seller-ledger', input: { ids: 'x', sellerId: SELLER } },
    ]);
  });

  it('serves the Market-wide ledger and its export, never cached', async () => {
    await boot();
    const session = admin();
    const LEDGER = '/commission-payouts/admin/ledger';
    const view = {
      entryId: id<'LedgerEntry'>(0xd001),
      sellerId: SELLER,
      storeName: 'Halal Corner',
      orderId: id<'Order'>(0xc021),
      orderReference: 'MP-7K3D-9QXA',
      sellerOrderId: id<'SellerOrder'>(0xc020),
      sellerOrderReference: null,
      orderLineId: null,
      kind: 'kind-of-later',
      direction: null,
      amount: 1200n,
      currency,
      rateBps: 1500,
      baseAmount: 8000n,
      rewardAmount: null,
      sourceId: null,
      occurredAt: START,
      recordedAt: START,
    };
    next = ok({ entries: [view], nextCursor: null, total: 1, page: 1, pageSize: 25 });
    const list = await call('get', 'admin', `${LEDGER}?sellerId=${SELLER}&page=1`, session);
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body).toEqual({
      entries: [
        {
          ...view,
          amount: '1200',
          baseAmount: '8000',
          occurredAt: START.toString(),
          recordedAt: START.toString(),
        },
      ],
      nextCursor: null,
      total: 1,
      page: 1,
      pageSize: 25,
    });
    next = err({ code: 'validation.failed', fields: [{ path: 'kind', code: 'needs-bound' }] });
    expect((await call('get', 'admin', `${LEDGER}?kind=sale`, session)).status).toBe(400);
    next = err({ code: 'commission-payouts.search-unavailable' });
    expect((await call('get', 'admin', `${LEDGER}?q=x`, session)).status).toBe(503);
    next = err({ code: 'commission-payouts.ledger-entry-not-found' });
    expect((await call('get', 'admin', `${LEDGER}/export?ids=x`, session)).status).toBe(404);
    next = err({ code: 'batch.too-large', max: 10_000 });
    expect((await call('get', 'admin', `${LEDGER}/export`, session)).status).toBe(413);
    expect(calls).toEqual([
      { name: 'market-ledger', input: { sellerId: SELLER, page: 1 } },
      { name: 'market-ledger', input: { kind: 'sale' } },
      { name: 'market-ledger', input: { q: 'x' } },
      { name: 'export-market-ledger', input: { ids: 'x' } },
      { name: 'export-market-ledger', input: {} },
    ]);
  });

  it('serves the orders of one payout and its statement to an admin and to the seller', async () => {
    await boot();
    const PAYOUT = id<'Payout'>(0xa601);
    const PART = id<'SellerOrder'>(0xa602);
    const file = {
      filename: 'payout-statement-0000a601-2026-11-03.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: ['\uFEFFPayout statement\r\n'],
    };
    const sums = {
      sales: 16500n,
      delivery: 1000n,
      commission: -2250n,
      refunds: -2250n,
      other: 0n,
      net: 13000n,
    };
    const page = {
      currency,
      items: [
        {
          sellerOrderId: PART,
          orderId: id<'Order'>(0xa603),
          reference: 'MP-7K3D-9QXA-1',
          paidAt: START,
          net: 13000n,
          sums,
          rate: { minBps: 1000, maxBps: 1500 },
          actions: ['open-order'],
        },
        {
          sellerOrderId: id<'SellerOrder'>(0xa604),
          orderId: null,
          reference: null,
          paidAt: START,
          net: 1n,
          sums: null,
          rate: null,
          actions: [],
        },
      ],
      totals: { ...sums, net: 13001n, withoutParts: 1 },
      netted: 1n,
      transfer: 13000n,
      counts: { all: 2, refunded: 1, other: 0 },
      wholeCounts: { all: 2, refunded: 1, other: 0 },
      total: 2,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
    };
    for (const [panel, session, prefix] of [
      ['admin', admin(), ''],
      ['seller', seller(), 'own-'],
    ] as const) {
      calls.length = 0;
      const base = `/commission-payouts/${panel}/payouts/${PAYOUT}`;
      next = ok(page);
      const listed = await call('get', panel, `${base}/orders?view=refunded&page=2`, session);
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toMatchObject({
        items: [
          {
            reference: 'MP-7K3D-9QXA-1',
            net: '13000',
            parts: { sales: '16500', commission: '-2250' },
            commissionRate: { minBps: 1000, maxBps: 1500 },
          },
          { reference: null, parts: null, commissionRate: null },
        ],
        totals: { net: '13001', withoutParts: 1 },
        netted: '1',
        transfer: '13000',
      });
      next = ok(file);
      expect((await call('get', panel, `${base}/orders/export?ids=${PART}`, session)).status).toBe(
        200,
      );
      const statement = await call('get', panel, `${base}/statement?format=csv`, session);
      expect(statement.headers['content-disposition']).toContain(file.filename);
      next = err({ code: 'commission-payouts.payout-not-found' });
      expect((await call('get', panel, `${base}/orders`, session)).status).toBe(404);
      expect(calls).toEqual([
        { name: `${prefix}payout-orders`, input: { view: 'refunded', page: 2, payoutId: PAYOUT } },
        { name: `export-${prefix}payout-orders`, input: { ids: PART, payoutId: PAYOUT } },
        { name: `${prefix}payout-statement`, input: { format: 'csv', payoutId: PAYOUT } },
        { name: `${prefix}payout-orders`, input: { payoutId: PAYOUT } },
      ]);
    }
    // The routes beside it keep their names: neither is read as a payout id.
    calls.length = 0;
    next = err({ code: 'access.denied' });
    await call('get', 'seller', '/commission-payouts/seller/payouts/next', seller());
    await call('get', 'seller', '/commission-payouts/seller/payouts/export', seller());
    await call('get', 'seller', `/commission-payouts/seller/payouts/${PAYOUT}`, seller());
    expect(calls.map((made) => made.name)).toEqual([
      'next-payout',
      'export-own-payouts',
      'own-payout',
    ]);
  });

  it('answers the commission invoice of a payout, never cached, and one not-found', async () => {
    await boot();
    const NOTE = id<'CommissionDocument'>(0xc0d1);
    const issuer = { legalName: 'Mondapac Pty Ltd', businessNumber: null };
    const amounts = { commission: 1500n, tax: 150n };
    const document = {
      ...{ documentId: NOTE, issuedAt: START, issuedOn: Temporal.PlainDate.from('2026-12-30') },
      ...{ charged: amounts, returned: { commission: 0n, tax: 0n } },
      parties: { issuer, recipient: null },
    };
    for (const [panel, session, name] of [
      ['admin', admin(), 'commission-invoice'],
      ['seller', seller(), 'own-commission-invoice'],
    ] as const) {
      const path = `/commission-payouts/${panel}/payouts/${PAYOUT}/invoice`;
      calls.length = 0;
      next = ok({
        ...document,
        ...{ payoutId: PAYOUT, documentNumber: 'COM-7KQ4M-000001', currency, lines: [] },
        notes: [
          {
            ...document,
            documentNumber: 'CMA-7KQ4M-000001',
            orderReference: null,
            ...{ charged: { commission: 0n, tax: 0n }, returned: amounts },
          },
        ],
        noteCount: 1,
      });
      const read = await call('get', panel, path, session);
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toMatchObject({
        ...{ documentNumber: 'COM-7KQ4M-000001', issuedOn: '2026-12-30', noteCount: 1 },
        parties: { issuer, recipient: null },
        total: { commission: '1500', tax: '150', total: '1650' },
        notes: [{ noteId: NOTE, returned: { total: '1650' } }],
      });
      for (const [code, status] of [
        ['commission-payouts.payout-not-found', 404],
        ['commission-payouts.commission-invoice-not-found', 404],
        ['access.denied', 403],
      ] as const) {
        next = err({ code });
        const refused = await call('get', panel, path, session);
        expect([refused.status, refused.headers['cache-control']]).toEqual([status, 'no-store']);
      }
      expect(calls[0]).toEqual({ name, input: { payoutId: PAYOUT } });
    }
  });

  it('answers the held money list and its export', async () => {
    await boot();
    const session = admin();
    const HELD = '/commission-payouts/admin/held-money';
    next = ok({
      items: [
        {
          key: `seller:${SELLER}`,
          kind: 'blocked',
          sellerId: SELLER,
          storeName: null,
          reason: 'below-minimum',
          scope: 'seller',
          origin: null,
          order: null,
          disputeId: null,
          since: START,
          amount: { amountMinor: 1234n, currency },
          alsoStopped: false,
          minimum: { amountMinor: 5000n, currency },
          account: null,
          actions: [],
        },
      ],
      counts: { all: 1, held: 0, blocked: 1, 'over-14-days': 0 },
      totalAmount: { amountMinor: 1234n, currency },
      total: 1,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
      searchCapped: false,
      capped: false,
      asOf: START,
    });
    const page = await call('get', 'admin', `${HELD}?view=blocked&page=1&minAmount=5`, session);
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toMatchObject({
      items: [
        {
          key: `seller:${SELLER}`,
          reason: 'below-minimum',
          since: START.toString(),
          amount: { amountMinor: '1234', currency },
          minimum: { amountMinor: '5000', currency },
        },
      ],
      counts: { blocked: 1, 'over-14-days': 0 },
      totalAmount: { amountMinor: '1234', currency },
    });
    next = err({ code: 'commission-payouts.search-unavailable' });
    expect((await call('get', 'admin', HELD, session)).status).toBe(503);
    next = err({ code: 'commission-payouts.held-money-row-not-found' });
    expect((await call('get', 'admin', `${HELD}/export?ids=x`, session)).status).toBe(404);
    next = ok({
      filename: 'held-money-2026-11-02.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: ['row'],
    });
    const file = await call('get', 'admin', `${HELD}/export?format=csv`, session);
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="held-money-2026-11-02.csv"',
    );
    expect(calls).toEqual([
      { name: 'held-money', input: { view: 'blocked', page: 1, minAmount: '5' } },
      { name: 'held-money', input: {} },
      { name: 'export-held-money', input: { ids: 'x' } },
      { name: 'export-held-money', input: { format: 'csv' } },
    ]);
  });

  describe('payout terms and holds', () => {
    const TERMS = `/commission-payouts/admin/sellers/${SELLER}/payout-terms`;
    const HOLDS = `/commission-payouts/admin/sellers/${SELLER}/payout-holds`;
    const HOLD = id<'PayoutHold'>(0xa501);
    const RELEASE = `/commission-payouts/admin/payout-holds/${HOLD}/release`;
    const VERSION = id<'SellerSettingVersion'>(0xa701);
    const CANCEL = `${TERMS}/versions/${VERSION}/cancel`;
    const change = {
      setting: 'payout-hold-carrier',
      number: 9,
      startsOn: null,
      followsId: null,
    };
    const terms = {
      sellerId: SELLER,
      now: START,
      currency,
      timeZone: 'Australia/Brisbane',
      settings: [
        {
          setting: 'payout-minimum',
          range: { min: 1, max: 100000 },
          own: 7500,
          market: 5000,
          since: START,
          versionId: VERSION,
          next: {
            id: VERSION,
            number: null,
            startsAt: START.add({ hours: 72 }),
            cancellable: true,
            sellerTold: false,
          },
          marketNext: { number: 6000, startsAt: START.add({ hours: 720 }) },
        },
      ],
      versions: [
        {
          id: VERSION,
          setting: 'payout-minimum',
          number: 7500,
          startsAt: START,
          state: 'cancelled',
          reason,
          scheduledAt: START,
          scheduledBy: 'Ada Admin',
          cancelled: { at: START, by: null, reason },
        },
      ],
    };
    const hold = {
      holdId: HOLD,
      sellerId: SELLER,
      sellerOrderId: null,
      reason: 'admin-review',
      origin: 'admin',
      placedAt: START,
      active: true,
      releasedAt: null,
      releaseReason: null,
    };

    it('reads the terms of a seller with instants as text, no-store', async () => {
      await boot();
      next = ok(terms);
      const read = await call('get', 'admin', TERMS, admin());
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      const at = START.toString();
      const [{ range, ...setting }] = terms.settings as [(typeof terms.settings)[0]];
      expect(read.body).toEqual({
        ...terms,
        now: at,
        settings: [
          {
            ...setting,
            ...range,
            since: at,
            next: { ...setting.next, startsAt: START.add({ hours: 72 }).toString() },
            marketNext: { number: 6000, startsAt: START.add({ hours: 720 }).toString() },
          },
        ],
        versions: [
          {
            ...terms.versions[0],
            startsAt: at,
            scheduledAt: at,
            cancelled: { at, by: null, reason },
          },
        ],
      });
      expect(calls).toEqual([{ name: 'view-terms', input: { sellerId: SELLER } }]);
    });

    it('previews, schedules and cancels a change, the seller and the change from the path', async () => {
      await boot();
      const session = admin();
      next = ok({
        ...{ sellerId: SELLER, setting: change.setting, before: null, after: 9 },
        steps: [{ startsAt: START, before: 7, after: 9 }],
        ...{ direction: 'worse', noticeHours: 720, startsAt: START, earliestDay: '2026-11-14' },
        ...{ tooEarly: true, atOnce: false, subject: 'schedule:payout-hold-carrier:ab' },
        ...{ currency, timeZone: 'Australia/Brisbane' },
      });
      const preview = await call('post', 'admin', `${TERMS}/preview`, session, change);
      expect(preview.status).toBe(200);
      expect(preview.headers['cache-control']).toBe('no-store');
      expect(preview.body).toEqual({
        ...{ setting: change.setting, before: null, after: 9 },
        steps: [{ startsAt: START.toString(), before: 7, after: 9 }],
        ...{ direction: 'worse', noticeHours: 720, startsAt: START.toString() },
        ...{ earliestDay: '2026-11-14', tooEarly: true, atOnce: false },
        ...{ subject: 'schedule:payout-hold-carrier:ab', currency, timeZone: 'Australia/Brisbane' },
      });
      next = ok({ id: VERSION, request: { id: REQUEST, number: 8 } });
      const scheduled = await call('post', 'admin', `${TERMS}/versions`, session, {
        ...change,
        reason,
      });
      expect(scheduled.status).toBe(201);
      expect(scheduled.body).toEqual({ id: VERSION, request: { id: REQUEST, number: 8 } });
      next = ok({ id: VERSION });
      const cancelled = await call('post', 'admin', CANCEL, session, { reason });
      expect(cancelled.status).toBe(200);
      expect(cancelled.body).toEqual({ id: VERSION });
      expect(calls).toEqual([
        { name: 'preview-terms', input: { ...change, sellerId: SELLER } },
        { name: 'schedule-terms', input: { ...change, reason, sellerId: SELLER } },
        { name: 'cancel-terms', input: { reason, sellerId: SELLER, versionId: VERSION } },
      ]);
    });

    it('treats a seller session on the terms routes as not signed in', async () => {
      await boot();
      next = ok(terms);
      // The use case sees no one (its gate then refuses).
      expect((await call('get', 'admin', TERMS, seller())).status).toBe(200);
      expect(actors).toEqual(['anonymous']);
    });

    it('refuses a terms or hold write without CSRF, and with a stray field', async () => {
      await boot();
      const session = admin();
      proveAll();
      const noCsrf = { cookie: session.cookie };

      for (const [path, body] of [
        [`${TERMS}/preview`, change],
        [`${TERMS}/versions`, { ...change, reason }],
        [CANCEL, { reason }],
      ] as const) {
        expect((await call('post', 'admin', path, noCsrf, body)).status).toBe(403);
        const stray = await call('post', 'admin', path, session, { ...body, sellerId: SELLER });
        expect(stray.status).toBe(400);
        expect(stray.body).toMatchObject({
          details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
        });
      }
      expect((await call('post', 'admin', HOLDS, noCsrf, { reason: 'admin-review' })).status).toBe(
        403,
      );
      expect((await call('post', 'admin', RELEASE, noCsrf, { reason: 'resolved' })).status).toBe(
        403,
      );
      expect(
        (await call('post', 'admin', HOLDS, session, { reason: 'admin-review', placedBy: 'x' }))
          .status,
      ).toBe(400);
      expect((await call('post', 'admin', RELEASE, session, { holdId: HOLD })).status).toBe(400);
      expect(calls).toEqual([]);
    });

    it('lists, places and releases holds', async () => {
      await boot();
      const session = admin();
      proveAll();

      next = ok({
        holds: [{ ...hold, actions: ['release'] }],
        counts: { active: 1, released: 0 },
        total: 1,
        page: 1,
        pageSize: 100,
        nextCursor: null,
      });
      const listed = await call('get', 'admin', HOLDS, session);
      expect(listed.status).toBe(200);
      expect(listed.body).toEqual({
        holds: [{ ...hold, placedAt: START.toString(), actions: ['release'] }],
        counts: { active: 1, released: 0 },
        total: 1,
        page: 1,
        pageSize: 100,
        nextCursor: null,
      });
      next = ok(hold);
      const placed = await call('post', 'admin', HOLDS, session, {
        reason: 'admin-review',
        sellerOrderId: id<'SellerOrder'>(0xc020),
      });
      expect(placed.status).toBe(201);
      expect(placed.headers['cache-control']).toBe('no-store');
      next = ok({ ...hold, active: false, releasedAt: START, releaseReason: 'resolved' });
      const released = await call('post', 'admin', RELEASE, session, { reason: 'resolved' });
      expect(released.status).toBe(200);
      expect(released.body).toMatchObject({
        active: false,
        releasedAt: START.toString(),
        releaseReason: 'resolved',
      });
      expect(calls).toEqual([
        { name: 'list-holds', input: { sellerId: SELLER } },
        {
          name: 'place-hold',
          input: {
            sellerId: SELLER,
            sellerOrderId: id<'SellerOrder'>(0xc020),
            reason: 'admin-review',
          },
        },
        { name: 'release-hold', input: { holdId: HOLD, reason: 'resolved' } },
      ]);
    });

    it('maps the refusals of the terms and hold routes', async () => {
      await boot();
      const session = admin();
      proveAll();
      const schedule = () =>
        call('post', 'admin', `${TERMS}/versions`, session, { ...change, reason });
      const cancel = () => call('post', 'admin', CANCEL, session, { reason });
      const cases: [string, number, () => ReturnType<typeof call>][] = [
        ['commission-payouts.version-conflict', 409, schedule],
        ['commission-payouts.seller-setting-pending', 409, schedule],
        ['commission-payouts.market-change-pending', 409, schedule],
        ['commission-payouts.seller-not-found', 404, schedule],
        ['second-factor.required', 403, schedule],
        ['commission-payouts.seller-setting-not-found', 404, cancel],
        ['commission-payouts.seller-setting-started', 409, cancel],
        ['commission-payouts.terms-unavailable', 503, () => call('get', 'admin', TERMS, session)],
        [
          'commission-payouts.seller-order-not-found',
          404,
          () => call('post', 'admin', HOLDS, session, { reason: 'admin-review' }),
        ],
        [
          'commission-payouts.hold-not-found',
          404,
          () => call('post', 'admin', RELEASE, session, { reason: 'resolved' }),
        ],
        [
          'commission-payouts.hold-already-released',
          409,
          () => call('post', 'admin', RELEASE, session, { reason: 'resolved' }),
        ],
        [
          'access.denied',
          403,
          () => call('post', 'admin', RELEASE, session, { reason: 'resolved' }),
        ],
      ];
      for (const [code, status, run] of cases) {
        next = err({ code });
        const response = await run();
        expect([code, response.status]).toEqual([code, status]);
        expect((response.body as { code: string }).code).toBe(code);
      }
    });
    const GUARDED: [string, 'post', () => string, object | undefined][] = [
      ['commission-payouts.payout-hold.place', 'post', () => HOLDS, { reason: 'admin-review' }],
      ['commission-payouts.payout-hold.release', 'post', () => RELEASE, { reason: 'resolved' }],
      ['commission-payouts.payout.approve', 'post', () => APPROVE, { amountMinor: '12500' }],
    ];

    // An approval's code is checked in the use case, which alone knows what the code is given for.
    const BY_THE_GUARD = GUARDED.filter(([key]) => key !== 'commission-payouts.payout.approve');
    it.each(BY_THE_GUARD)(
      'answers second-factor.required to %s (%s) without a fresh proof, and a proof of another action does not do',
      async (action, method, path, body) => {
        await boot();
        next = ok(hold);
        const session = admin();
        const refused = await call(method, 'admin', path(), session, body);
        expect(refused.status).toBe(403);
        expect(refused.body).toEqual({
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey: action },
        });
        for (const other of GUARDED.map(([key]) => key).filter((key) => key !== action)) {
          prove(other);
        }
        expect((await call(method, 'admin', path(), session, body)).status).toBe(403);
        expect(calls).toEqual([]);
        prove(action);
        expect((await call(method, 'admin', path(), session, body)).status).toBeLessThan(300);
        expect(calls).toHaveLength(1);
      },
    );

    it.each(GUARDED)(
      'refuses an acting-as session on %s (%s), proof or not',
      async (action, method, path, body) => {
        await boot();
        const session = admin();
        proveAll();
        const authenticator = app!.get<Authenticator>(AUTHENTICATOR);
        const real = authenticator.authenticate.bind(authenticator);
        const spy = jest.spyOn(authenticator, 'authenticate').mockImplementation(async (m, c) => {
          const result = await real(m, c);
          return result.ok
            ? ok({
                ...result.value,
                actingAs: { sellerId: '01990000-0000-7000-8000-0000000000aa' },
              })
            : result;
        });
        try {
          const refused = await call(method, 'admin', path(), session, body);
          // An acting-as session is not an admin session on an admin route: the exact answer.
          expect(refused.status).toBe(401);
          expect(refused.body).toEqual({ statusCode: 401, code: 'session.invalid' });
        } finally {
          spy.mockRestore();
        }
        expect(calls).toEqual([]);
        expect(action).toBeDefined();
      },
    );
  });

  describe("the Market's commission", () => {
    const ROUTE = '/commission-payouts/admin/market-commission';
    const VERSION = id<'MarketCommissionVersion'>(0xa601);
    const change = {
      setting: 'general-rate',
      value: { rateBps: 1600 },
      startsOn: '2027-03-01',
      followsId: null,
    };
    const reason = 'Yearly price review';
    const writes = [
      ['preview-market-commission', `${ROUTE}/preview`, change],
      ['schedule-market-commission', `${ROUTE}/versions`, { ...change, reason }],
      ['cancel-market-commission', `${ROUTE}/versions/${VERSION}/cancel`, { reason }],
    ] as const;

    it('reads for an admin with instants and amounts as text, no-store', async () => {
      await boot();
      next = ok({
        now: START,
        currency,
        timeZone: 'Etc/UTC',
        settings: [
          {
            setting: 'general-rate',
            fields: [],
            value: { rateBps: 1500 },
            since: null,
            versionId: null,
            next: {
              id: VERSION,
              value: { rateBps: 1600 },
              startsAt: START,
              cancellable: true,
              sellersTold: true,
            },
          },
        ],
        versions: [],
        sellersWithOwnRate: 2,
        categoriesWithDifference: 0,
        rewardsAllowed: false,
        safety: {
          largestTransfer: { amount: 500000n, currency },
          dailyAlert: null,
          bankChangeWaitHours: 24,
          firstPayoutByAdmin: true,
        },
      });
      const read = await call('get', 'admin', ROUTE, admin());
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toMatchObject({
        now: START.toString(),
        settings: [{ next: { id: VERSION, startsAt: START.toString() } }],
        safety: { largestTransfer: { amount: '500000', currency }, dailyAlert: null },
      });
    });

    it('passes a change and a cancellation through, the id from the path', async () => {
      await boot();
      const session = admin();
      next = ok({ id: VERSION });
      const scheduled = await call('post', 'admin', `${ROUTE}/versions`, session, writes[1][2]);
      expect([scheduled.status, scheduled.body]).toEqual([201, { id: VERSION }]);
      const cancelled = await call('post', 'admin', writes[2][1], session, { reason });
      expect([cancelled.status, cancelled.body]).toEqual([200, { id: VERSION }]);
      expect(calls).toEqual([
        { name: 'schedule-market-commission', input: { ...change, reason } },
        { name: 'cancel-market-commission', input: { reason, versionId: VERSION } },
      ]);
    });

    it.each(writes)('refuses %s without CSRF and with a stray field', async (_name, path, body) => {
      await boot();
      const session = admin();
      const bare = await call('post', 'admin', path, { cookie: session.cookie }, body);
      expect(bare.status).toBe(403);
      const stray = await call('post', 'admin', path, session, { ...body, scheduledBy: 'x' });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'scheduledBy', code: 'unknown-field' }] },
      });
      expect(calls).toEqual([]);
    });

    it('treats a seller session as not signed in', async () => {
      await boot();
      next = err({ code: 'access.denied' });
      expect((await call('get', 'admin', ROUTE, seller())).status).toBe(403);
      expect(actors).toEqual(['anonymous']);
    });

    it('names what the two-step code is asked for, and maps the other refusals', async () => {
      await boot();
      const session = admin();
      const actionKey = 'commission-payouts.market-commission.schedule';
      next = err({ code: 'second-factor.required', actionKey, subject: 'abc' });
      const refused = await call('post', 'admin', writes[1][1], session, writes[1][2]);
      expect(refused.status).toBe(403);
      expect(refused.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey, subject: 'abc' },
      });
      for (const [code, status] of [
        ['access.denied', 403],
        ['commission-payouts.version-conflict', 409],
        ['commission-payouts.market-commission-pending', 409],
        ['commission-payouts.market-commission-started', 409],
        ['commission-payouts.market-commission-not-found', 404],
        ['commission-payouts.rate-unavailable', 503],
        ['commission-payouts.unavailable', 503],
      ] as const) {
        next = err({ code });
        const answer = await call('post', 'admin', writes[2][1], session, { reason });
        expect([answer.status, (answer.body as { code: string }).code]).toEqual([status, code]);
      }
    });
  });

  describe("the categories' commission differences", () => {
    const ROUTE = '/commission-payouts/admin/category-differences';
    const VERSION = id<'CategoryDifferenceVersion'>(0xa701);
    const category = id<'Category'>(0xa702);
    const change = {
      ...{ categoryId: category, differenceBps: -300, startsOn: '2027-03-01', followsId: null },
    };
    const reason = 'Fresh meat has thin margins';
    const writes = [
      ['preview-category-difference', `${ROUTE}/preview`, change],
      ['schedule-category-difference', `${ROUTE}/versions`, { ...change, reason }],
      ['cancel-category-difference', `${ROUTE}/versions/${VERSION}/cancel`, { reason }],
    ] as const;

    it('reads for an admin with instants as text, no-store', async () => {
      await boot();
      next = ok({
        ...{ now: START, timeZone: 'Etc/UTC', maxDifferenceBps: 3000, generalRateBps: 1500 },
        generalNext: { rateBps: 1600, startsAt: START },
        differences: [
          {
            ...{ categoryId: category, path: 'Meat', inUse: true, differenceBps: null },
            ...{ since: null, versionId: VERSION },
            next: {
              ...{ id: VERSION, differenceBps: -300, startsAt: START },
              ...{ cancellable: true, sellersTold: false },
            },
          },
        ],
        ...{ categories: [], versions: [], sellersWithOwnRate: 2 },
      });
      const read = await call('get', 'admin', ROUTE, admin());
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toMatchObject({
        now: START.toString(),
        generalNext: { rateBps: 1600, startsAt: START.toString() },
        differences: [{ since: null, next: { differenceBps: -300, startsAt: START.toString() } }],
      });
    });

    it('passes a change and a cancellation through, the id from the path', async () => {
      await boot();
      const session = admin();
      next = ok({ id: VERSION });
      const scheduled = await call('post', 'admin', writes[1][1], session, writes[1][2]);
      expect([scheduled.status, scheduled.body]).toEqual([201, { id: VERSION }]);
      const cancelled = await call('post', 'admin', writes[2][1], session, { reason });
      expect([cancelled.status, cancelled.body]).toEqual([200, { id: VERSION }]);
      expect(calls).toEqual([
        { name: 'schedule-category-difference', input: { ...change, reason } },
        { name: 'cancel-category-difference', input: { reason, versionId: VERSION } },
      ]);
    });

    it.each(writes)('refuses %s without CSRF and with a stray field', async (_name, path, body) => {
      await boot();
      const session = admin();
      const bare = await call('post', 'admin', path, { cookie: session.cookie }, body);
      expect(bare.status).toBe(403);
      const stray = await call('post', 'admin', path, session, { ...body, scheduledBy: 'x' });
      expect(stray.status).toBe(400);
      expect(calls).toEqual([]);
    });

    it('treats a seller session as not signed in, and names the category in the way', async () => {
      await boot();
      next = err({ code: 'access.denied' });
      expect((await call('get', 'admin', ROUTE, seller())).status).toBe(403);
      expect(actors).toEqual(['anonymous']);
      const inTheWay = { id: category, path: 'Meat > Lamb' };
      next = err({ code: 'commission-payouts.category-change-pending', category: inTheWay });
      const refused = await call('post', 'admin', writes[0][1], admin(), change);
      expect(refused.status).toBe(409);
      expect(refused.body).toMatchObject({ details: { category: inTheWay } });
    });
  });

  describe('payouts', () => {
    const rowBody = {
      ...row,
      gross: { amountMinor: '12500', currency },
      netted: { amountMinor: '0', currency },
      transfer: { amountMinor: '12500', currency },
      slotAt: START.toString(),
      createdAt: START.toString(),
      stateChangedAt: START.toString(),
    };

    it('lists and reads payouts for an admin, with money as strings and no-store', async () => {
      await boot();
      const session = admin();
      const counts = {
        all: 4,
        'awaiting-approval': 1,
        sending: 1,
        paid: 1,
        failed: 1,
        'not-sent': 0,
      };
      const listPage = {
        counts,
        total: null,
        page: null,
        pageSize: 5,
        nextCursor: 'c1',
        searchCapped: false,
      };
      const listRow = { ...row, activeHoldId: null, actions: ['open', 'approve'] };
      next = ok({ payouts: [listRow], ...listPage });
      const listed = await call(
        'get',
        'admin',
        `${PAYOUTS}?status=awaiting-approval&limit=5&cursor=abc`,
        session,
      );
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toEqual({
        payouts: [{ ...rowBody, activeHoldId: null, actions: ['open', 'approve'] }],
        ...listPage,
      });

      next = ok({
        ...row,
        approval: {
          approvedBy: ADMIN,
          approvedByName: 'Dana Ali',
          approvedAt: START,
          approvedTransfer: money(12500n),
        },
        items: [
          {
            sellerOrderId: id<'SellerOrder'>(0xc020),
            orderId: id<'Order'>(0xc021),
            reference: 'MP-7K3D-9QXA-2',
            amount: money(12500n),
          },
        ],
        accountReadiness: 'ready',
        lastBankChangeAt: null,
        bankChangeKnown: false,
        history: [
          { state: 'awaiting-approval', at: START, admin: null, outcomeCode: null },
          {
            state: 'approved',
            at: START,
            admin: { accountId: ADMIN, name: 'Dana Ali' },
            outcomeCode: null,
          },
        ],
        lateTransfer: null,
        split: { partNo: 1, partCount: 2, total: money(900000n) },
        parts: [
          {
            payoutId: PAYOUT,
            partNo: 1,
            state: 'awaiting-approval',
            transfer: money(12500n),
            netted: money(-300n),
            orderCount: 1,
            aboveLimit: false,
            aboveLimitReason: null,
          },
        ],
        limits: {
          perTransfer: money(500000n),
          todayTotal: money(0n),
          dailyAlertLevel: money(2000000n),
          overDailyAlertLevel: false,
          transferAboveLimit: false,
        },
      });
      const read = await call('get', 'admin', `${PAYOUTS}/${PAYOUT}`, session);
      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({
        ...rowBody,
        approval: { approvedBy: ADMIN, approvedByName: 'Dana Ali' },
        items: [
          {
            orderId: id<'Order'>(0xc021),
            reference: 'MP-7K3D-9QXA-2',
            amount: { amountMinor: '12500' },
          },
        ],
        accountReadiness: 'ready',
        lastBankChangeAt: null,
        bankChangeKnown: false,
        history: [
          { state: 'awaiting-approval', adminId: null, adminName: null, outcomeCode: null },
          { state: 'approved', at: START.toString(), adminId: ADMIN, adminName: 'Dana Ali' },
        ],
        lateTransfer: null,
        split: { partNo: 1, partCount: 2, total: { amountMinor: '900000', currency } },
        parts: [
          {
            partNo: 1,
            transfer: { amountMinor: '12500', currency },
            netted: { amountMinor: '-300', currency },
            orderCount: 1,
            aboveLimit: false,
          },
        ],
        limits: { perTransfer: { amountMinor: '500000', currency } },
      });
      expect(calls.map((c) => c.name)).toEqual(['list-payouts', 'view-payout']);
      expect(calls[0]!.input).toEqual({ status: 'awaiting-approval', cursor: 'abc', limit: 5 });
      expect(calls[1]!.input).toEqual({ payoutId: PAYOUT });
    });

    it('serves the balance of the last payout run to an admin, and nothing for an unread one', async () => {
      await boot();
      const session = admin();
      const FUNDING = '/commission-payouts/admin/payout-funding';
      next = ok(null);
      const first = await call('get', 'admin', FUNDING, session);
      expect([first.status, first.body]).toEqual([200, { check: null }]);
      expect(first.headers['cache-control']).toBe('no-store');
      next = ok({
        checkedAt: START,
        current: true,
        outcome: 'unreadable',
        available: null,
        pending: null,
        needed: money(900n),
        waiting: money(900n),
        waitingCount: 1,
        missing: money(700n),
        aboveLimit: { payoutId: PAYOUT, amount: money(800n), count: 1 },
      });
      expect((await call('get', 'admin', FUNDING, session)).body).toEqual({
        check: {
          checkedAt: START.toString(),
          current: true,
          outcome: 'unreadable',
          available: null,
          pending: null,
          needed: { amountMinor: '900', currency },
          waiting: { amountMinor: '900', currency },
          waitingCount: 1,
          missing: { amountMinor: '700', currency },
          aboveLimit: { payoutId: PAYOUT, amount: { amountMinor: '800', currency }, count: 1 },
        },
      });
      next = err({ code: 'access.denied' });
      expect((await call('get', 'admin', FUNDING, session)).status).toBe(403);
      // The seller's cookie on the admin panel: the use case sees no one (its gate then refuses).
      await call('get', 'admin', FUNDING, seller());
      expect(actors.at(-1)).toBe('anonymous');
    });

    it('serves the totals of the accounting Overview to an admin, each amount with its currency', async () => {
      await boot();
      const session = admin();
      const OWED = '/commission-payouts/admin/owed-to-sellers';
      const DISPUTES = '/commission-payouts/admin/open-disputes';
      const part = (amount: string) => ({ amountMinor: amount, currency });
      const day = Temporal.PlainDate.from('2026-10-15');
      const totals = {
        countedAt: START,
        currency,
        total: 1500n,
        ready: 500n,
        waiting: 400n,
        inPayouts: 300n,
        held: 200n,
        blocked: 100n,
        sellersOwe: 70n,
        notScheduled: 0n,
      };
      const body = {
        countedAt: START.toString(),
        total: part('1500'),
        ready: part('500'),
        waiting: part('400'),
        inPayouts: part('300'),
        held: part('200'),
        blocked: part('100'),
        sellersOwe: part('70'),
        notScheduled: part('0'),
      };
      next = ok({ ...totals, nextRun: null });
      const first = await call('get', 'admin', OWED, session);
      expect([first.status, first.body]).toEqual([200, { ...body, nextRun: null }]);
      expect(first.headers['cache-control']).toBe('no-store');
      next = ok({ ...totals, nextRun: { at: START, day, needed: 600n } });
      expect((await call('get', 'admin', OWED, session)).body).toEqual({
        ...body,
        nextRun: { at: START.toString(), day: '2026-10-15', needed: part('600') },
      });
      next = ok({ count: 2, amounts: [{ amount: 900n, currency }] });
      const disputes = await call('get', 'admin', DISPUTES, session);
      expect([disputes.status, disputes.body]).toEqual([200, { count: 2, amounts: [part('900')] }]);
      expect(disputes.headers['cache-control']).toBe('no-store');
      expect(calls.map((c) => c.name)).toEqual([
        'owed-to-sellers',
        'owed-to-sellers',
        'open-disputes',
      ]);
      for (const path of [OWED, DISPUTES]) {
        next = err({ code: 'access.denied' });
        expect((await call('get', 'admin', path, session)).status).toBe(403);
        next = err({ code: 'commission-payouts.unavailable' });
        expect((await call('get', 'admin', path, session)).status).toBe(503);
        // The seller's cookie on the admin panel: the use case sees no one (its gate then refuses).
        await call('get', 'admin', path, seller());
        expect(actors.at(-1)).toBe('anonymous');
      }
    });

    it('passes the super list query through, with page numbers as numbers and a bad number refused', async () => {
      await boot();
      const session = admin();
      next = ok({
        payouts: [],
        counts: { all: 0, 'awaiting-approval': 0, sending: 0, paid: 0, failed: 0, 'not-sent': 0 },
        total: 0,
        page: 2,
        pageSize: 10,
        nextCursor: null,
        searchCapped: false,
      });
      const listed = await call(
        'get',
        'admin',
        `${PAYOUTS}?view=sending&search=spice&sort=amount&direction=asc&page=2&pageSize=10&minAmount=100`,
        session,
      );
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ total: 0, page: 2, pageSize: 10 });
      await call('get', 'admin', `${PAYOUTS}?page=two`, session);
      expect(calls.map((c) => c.input)).toEqual([
        {
          view: 'sending',
          search: 'spice',
          sort: 'amount',
          direction: 'asc',
          page: 2,
          pageSize: 10,
          minAmount: '100',
        },
        { page: -1 },
      ]);
    });

    it('streams the export as an attachment and refuses an export over the cap with its total', async () => {
      await boot();
      const session = admin();
      // The controller reads the chunks with for await, which takes a plain list as well.
      const chunks = ['\uFEFFPayout ID\r\n', `${PAYOUT}\r\n`];
      next = ok({
        filename: 'payouts-2026-11-02.csv',
        contentType: 'text/csv; charset=utf-8',
        chunks,
      });
      const file = await call('get', 'admin', `${PAYOUTS}/export?view=paid&columns=gross`, session);
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="payouts-2026-11-02.csv"',
      );
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.text).toContain(PAYOUT);
      expect(calls).toEqual([
        { name: 'export-payouts', input: { view: 'paid', columns: 'gross' } },
      ]);

      next = err({ code: 'batch.too-large', max: 10000, total: 12000 });
      const big = await call('get', 'admin', `${PAYOUTS}/export`, session);
      expect(big.status).toBe(413);
      expect(big.body).toEqual({
        statusCode: 413,
        code: 'batch.too-large',
        details: { max: 10000, total: 12000 },
      });
      next = err({ code: 'commission-payouts.search-unavailable' });
      expect((await call('get', 'admin', `${PAYOUTS}?search=spice`, session)).status).toBe(503);
    });

    it('approves with the echoed amount, answers 200 and passes the id and amount through', async () => {
      await boot();
      const session = admin();
      prove('commission-payouts.payout.approve');
      next = ok(approved);
      const response = await call('post', 'admin', APPROVE, session, { amountMinor: '12500' });
      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        payoutId: PAYOUT,
        state: 'approved',
        transfer: { amountMinor: '12500', currency },
        approvedBy: ADMIN,
        approvedAt: START.toString(),
      });
      expect(calls).toEqual([
        { name: 'approve-payout', input: { payoutId: PAYOUT, amountMinor: '12500' } },
      ]);
    });

    it('passes the reason of a transfer above the limit, and names what the code is asked for', async () => {
      await boot();
      const session = admin();
      const body = { amountMinor: '900000', aboveLimitReason: 'order-checked' };
      const actionKey = 'commission-payouts.payout.approve';
      const subject = `${PAYOUT}:900000:order-checked`;
      next = err({ code: 'second-factor.required', actionKey, subject });
      const refused = await call('post', 'admin', APPROVE, session, body);
      expect(refused.status).toBe(403);
      expect(refused.body).toEqual({
        statusCode: 403,
        code: 'second-factor.required',
        details: { actionKey, subject },
      });
      expect(calls).toEqual([{ name: 'approve-payout', input: { payoutId: PAYOUT, ...body } }]);
    });

    it('refuses an approval without CSRF, with a stray field or as text', async () => {
      await boot();
      const session = admin();
      proveAll();
      next = ok(approved);
      expect(
        (await call('post', 'admin', APPROVE, { cookie: session.cookie }, { amountMinor: '1' }))
          .status,
      ).toBe(403);
      const stray = await call('post', 'admin', APPROVE, session, {
        amountMinor: '1',
        approvedBy: 'x',
      });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'approvedBy', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(APPROVE)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it('maps the refusals of the payout routes to their exact status and code', async () => {
      await boot();
      const session = admin();
      proveAll();
      const approve = () => call('post', 'admin', APPROVE, session, { amountMinor: '12500' });
      const cases: [string, number][] = [
        ['commission-payouts.payout.amount-changed', 409],
        ['commission-payouts.payout.not-awaiting-approval', 409],
        ['commission-payouts.payout-not-found', 404],
        ['access.denied', 403],
      ];
      for (const [errorCode, status] of cases) {
        next = err({ code: errorCode });
        const response = await approve();
        expect([errorCode, response.status]).toEqual([errorCode, status]);
        expect((response.body as { code: string }).code).toBe(errorCode);
      }
      next = err({ code: 'commission-payouts.payout-not-found' });
      expect((await call('get', 'admin', `${PAYOUTS}/${PAYOUT}`, session)).status).toBe(404);
      next = err({ code: 'validation.failed', fields: [{ path: 'status', code: 'value' }] });
      const invalid = await call('get', 'admin', `${PAYOUTS}?status=nope`, session);
      expect(invalid.status).toBe(400);
      expect(invalid.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'status', code: 'value' }] },
      });
    });

    it('treats a seller session on the admin payout routes as not signed in', async () => {
      await boot();
      next = ok({ payouts: [], nextCursor: null });
      // The seller's cookie on the admin panel: the use case sees no one (its gate then refuses).
      const response = await call('get', 'admin', PAYOUTS, seller());
      expect(response.status).toBe(200);
      expect(actors).toEqual(['anonymous']);
    });

    it('serves the seller its next payout, history and holds, without internal fields', async () => {
      await boot();
      const session = seller();
      next = ok({
        slotAt: START,
        zone: 'Australia/Sydney',
        estimatedAmount: money(12500n),
        blockReason: 'below-minimum',
      });
      const nextResponse = await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts/next',
        session,
      );
      expect(nextResponse.status).toBe(200);
      expect(nextResponse.headers['cache-control']).toBe('no-store');
      expect(nextResponse.body).toEqual({
        slotAt: START.toString(),
        zone: 'Australia/Sydney',
        estimatedAmount: { amountMinor: '12500', currency },
        blockReason: 'below-minimum',
      });

      next = ok({
        payouts: [
          {
            payoutId: PAYOUT,
            status: 'not-sent',
            gross: money(12500n),
            netted: money(0n),
            transfer: money(12500n),
            slotAt: START,
            createdAt: START,
            updatedAt: START,
            reason: 'cooling-off',
            actions: ['open'],
          },
        ],
        counts: {
          all: 1,
          scheduled: 0,
          'awaiting-approval': 0,
          'on-its-way': 0,
          paid: 0,
          'not-sent': 1,
          failed: 0,
          settled: 0,
        },
        total: null,
        page: null,
        pageSize: 5,
        nextCursor: null,
      });
      const history = await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts?limit=5',
        session,
      );
      expect(history.status).toBe(200);
      expect(history.body).toMatchObject({
        payouts: [
          { payoutId: PAYOUT, status: 'not-sent', reason: 'cooling-off', actions: ['open'] },
        ],
        counts: { all: 1, 'not-sent': 1 },
        total: null,
        page: null,
        pageSize: 5,
        nextCursor: null,
      });
      expect(Object.keys((history.body as { payouts: object[] }).payouts[0]!).sort()).toEqual([
        'actions',
        'createdAt',
        'gross',
        'netted',
        'payoutId',
        'reason',
        'slotAt',
        'status',
        'transfer',
        'updatedAt',
      ]);

      next = ok([
        {
          sellerOrderId: id<'SellerOrder'>(0xc020),
          amount: money(900n),
          reason: 'on-hold',
          availableFrom: null,
        },
      ]);
      const holds = await call('get', 'seller', '/commission-payouts/seller/payout-holds', session);
      expect(holds.status).toBe(200);
      expect(holds.body).toEqual({
        holds: [
          {
            sellerOrderId: id<'SellerOrder'>(0xc020),
            amount: { amountMinor: '900', currency },
            reason: 'on-hold',
            availableFrom: null,
          },
        ],
      });
      // Page numbers arrive as numbers; the filters as text for the use case to check.
      await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts?page=2&pageSize=25&status=paid&sort=amount',
        session,
      );
      // Previous/Next by creation, with the cursor that names its sort; the use case checks both.
      const cursor = `created.1793998800000.${PAYOUT}`;
      await call(
        'get',
        'seller',
        `/commission-payouts/seller/payouts?limit=5&sort=created&cursor=${cursor}`,
        session,
      );
      expect(calls.map((c) => c.name)).toEqual([
        'next-payout',
        'own-payouts',
        'own-payout-holds',
        'own-payouts',
        'own-payouts',
      ]);
      expect(calls[1]!.input).toEqual({ limit: 5 });
      expect(calls[3]!.input).toEqual({ page: 2, pageSize: 25, status: 'paid', sort: 'amount' });
      expect(calls[4]!.input).toEqual({ limit: 5, sort: 'created', cursor });
    });

    it('sends the seller its payouts file, and maps a refusal', async () => {
      await boot();
      const session = seller();
      const chunks = ['\uFEFFPayout ID,Status,Amount,Currency,Payout on\r\n', 'row\r\n'];
      next = ok({
        filename: 'payouts-2026-11-02.csv',
        contentType: 'text/csv; charset=utf-8',
        chunks,
      });
      const file = await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts/export?status=paid&format=csv',
        session,
      );
      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toBe(
        'attachment; filename="payouts-2026-11-02.csv"',
      );
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.text).toContain('Payout on');
      expect(file.text).toContain('row');
      next = err({ code: 'commission-payouts.payout-not-found' });
      const missing = await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts/export?ids=x',
        session,
      );
      expect(missing.status).toBe(404);
      next = err({ code: 'batch.too-large', max: 10000, total: 10001 });
      expect(
        (await call('get', 'seller', '/commission-payouts/seller/payouts/export', session)).status,
      ).toBe(413);
      // The store's zone could not be read: no file in a zone the screen does not use.
      next = err({ code: 'commission-payouts.unavailable' });
      const noZone = await call(
        'get',
        'seller',
        '/commission-payouts/seller/payouts/export?sort=created&columns=created,updated',
        session,
      );
      expect(noZone.status).toBe(503);
      expect(calls).toEqual([
        { name: 'export-own-payouts', input: { status: 'paid', format: 'csv' } },
        { name: 'export-own-payouts', input: { ids: 'x' } },
        { name: 'export-own-payouts', input: {} },
        {
          name: 'export-own-payouts',
          input: { sort: 'created', columns: 'created,updated' },
        },
      ]);
    });

    it('treats an admin session on the seller payout routes as not signed in', async () => {
      await boot();
      next = err({ code: 'access.denied' });
      for (const path of ['payouts/next', 'payouts', 'payout-holds']) {
        const response = await call('get', 'seller', `/commission-payouts/seller/${path}`, admin());
        expect(response.status).toBe(403);
      }
      expect(actors).toEqual(['anonymous', 'anonymous', 'anonymous']);
    });
  });
});
