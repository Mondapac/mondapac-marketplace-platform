import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { DeleteProductReview } from '../src/modules/reviews/application/use-cases/delete-product-review.use-case';
import { EditProductReview } from '../src/modules/reviews/application/use-cases/edit-product-review.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { ViewSellerReviewStats } from '../src/modules/reviews/application/use-cases/view-seller-review-stats.use-case';
import { ListReplyTemplates } from '../src/modules/reviews/application/use-cases/list-reply-templates.use-case';
import { CreateReplyTemplate } from '../src/modules/reviews/application/use-cases/create-reply-template.use-case';
import { EditReplyTemplate } from '../src/modules/reviews/application/use-cases/edit-reply-template.use-case';
import { DeleteReplyTemplate } from '../src/modules/reviews/application/use-cases/delete-reply-template.use-case';
import { EditReviewReply } from '../src/modules/reviews/application/use-cases/edit-review-reply.use-case';
import { ListSellerReviews } from '../src/modules/reviews/application/use-cases/list-seller-reviews.use-case';
import { ReplyToReview } from '../src/modules/reviews/application/use-cases/reply-to-review.use-case';
import { ReportReviewAsBuyer } from '../src/modules/reviews/application/use-cases/report-review-as-buyer.use-case';
import { ReportReview } from '../src/modules/reviews/application/use-cases/report-review.use-case';
import { ListMyReviews } from '../src/modules/reviews/application/use-cases/list-my-reviews.use-case';
import { ListProductReviews } from '../src/modules/reviews/application/use-cases/list-product-reviews.use-case';
import { ListToReview } from '../src/modules/reviews/application/use-cases/list-to-review.use-case';
import { ListModerationQueue } from '../src/modules/reviews/application/use-cases/list-moderation-queue.use-case';
import { ModerateReview } from '../src/modules/reviews/application/use-cases/moderate-review.use-case';
import { RemoveReview } from '../src/modules/reviews/application/use-cases/remove-review.use-case';
import { ViewModerationReview } from '../src/modules/reviews/application/use-cases/view-moderation-review.use-case';
import { RateSellerOrder } from '../src/modules/reviews/application/use-cases/rate-seller-order.use-case';
import { AddReviewPhoto } from '../src/modules/reviews/application/use-cases/add-review-photo.use-case';
import { ReadModerationReviewPhoto } from '../src/modules/reviews/application/use-cases/read-moderation-review-photo.use-case';
import { ReadOwnReviewPhoto } from '../src/modules/reviews/application/use-cases/read-own-review-photo.use-case';
import { ReadPublicReviewPhoto } from '../src/modules/reviews/application/use-cases/read-public-review-photo.use-case';
import { RemoveOwnReviewPhoto } from '../src/modules/reviews/application/use-cases/remove-own-review-photo.use-case';
import { RemoveReviewPhotoAsModerator } from '../src/modules/reviews/application/use-cases/remove-review-photo-as-moderator.use-case';
import { SubmitProductReview } from '../src/modules/reviews/application/use-cases/submit-product-review.use-case';
import { ViewProductSummary } from '../src/modules/reviews/application/use-cases/view-product-summary.use-case';
import { ViewSellerSummary } from '../src/modules/reviews/application/use-cases/view-seller-summary.use-case';
import { REVIEWS_STATUS } from '../src/modules/reviews/presentation/http-answers';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The reviews routes over HTTP: the real guards and controllers; the use cases are stubs, so this
// proves the session, the population of each route, CSRF, the closed body and query, the status
// of each refusal, the answer shape and `no-store`. The use cases have their own spec.

const START = Temporal.Instant.from('2026-10-25T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER_MEMBER = id<'Account'>(0xa201);
const SELLER = id<'Seller'>(0xe0a5);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the reviews routes to its exact status', () => {
  expect(REVIEWS_STATUS).toEqual({
    'validation.failed': 400,
    'reviews.not-eligible': 403,
    'reviews.own-store': 403,
    'reviews.own-review': 403,
    'reviews.disabled': 404,
    'reviews.not-found': 404,
    'reviews.window-closed': 409,
    'reviews.already-reviewed': 409,
    'reviews.already-rated': 409,
    'reviews.already-replied': 409,
    'reviews.not-editable': 409,
    'reviews.edit-window-closed': 409,
    'reviews.not-moderatable': 409,
    'reviews.photos-disabled': 404,
    'reviews.photo-limit': 409,
    'reviews.template-limit': 409,
    'reviews.rate-limited': 429,
    'reviews.unavailable': 503,
    'file.too-large': 413,
    'file.unsupported-type': 415,
    'file.too-small': 422,
    'file.too-many-pixels': 422,
    'file.unreadable': 422,
    'file.infected': 422,
    'file.scan-unavailable': 503,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
  });
});

describe.each(TEST_MARKETS)('reviews over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (_c: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });
  const REVIEW = id<'ProductReview'>(0xe001);
  const PRODUCT = id<'Product'>(0xe002);
  const SELLER_ORDER = id<'SellerOrder'>(0xe003);
  const PHOTO = '0193f1c2-0000-7000-8000-00000000e0a1';

  async function boot() {
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        [
          ['list-to-review', ListToReview],
          ['list-my-reviews', ListMyReviews],
          ['submit', SubmitProductReview],
          ['edit', EditProductReview],
          ['delete', DeleteProductReview],
          ['rate', RateSellerOrder],
          ['list-product-reviews', ListProductReviews],
          ['product-summary', ViewProductSummary],
          ['seller-summary', ViewSellerSummary],
          ['queue', ListModerationQueue],
          ['view-review', ViewModerationReview],
          ['moderate', ModerateReview],
          ['remove', RemoveReview],
          ['seller-list', ListSellerReviews],
          ['seller-reply', ReplyToReview],
          ['seller-edit-reply', EditReviewReply],
          ['seller-report', ReportReview],
          ['seller-stats', ViewSellerReviewStats],
          ['template-list', ListReplyTemplates],
          ['template-create', CreateReplyTemplate],
          ['template-edit', EditReplyTemplate],
          ['template-delete', DeleteReplyTemplate],
          ['buyer-report', ReportReviewAsBuyer],
          ['add-photo', AddReviewPhoto],
          ['remove-own-photo', RemoveOwnReviewPhoto],
          ['read-own-photo', ReadOwnReviewPhoto],
          ['read-public-photo', ReadPublicReviewPhoto],
          ['read-mod-photo', ReadModerationReviewPhoto],
          ['remove-mod-photo', RemoveReviewPhotoAsModerator],
        ].reduce(
          (b, [name, type]) => b.overrideProvider(type as never).useValue(stub(name as string)),
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock)),
        ),
    }));
    for (const [accountId, population, label] of [
      [CUSTOMER, 'customer', 'shopper'],
      [ADMIN, 'admin', 'admin'],
      [SELLER_MEMBER, 'seller', 'merchant'],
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
    // The shop's approved access and its active member (the Seller Owner role), as identity holds them.
    await app
      .get(SeedRoles)
      .execute(
        testCallContext(testMarketContext(code, PLATFORM_TENANT_ID), 'system', 'reviews-seed-0001'),
        {},
      );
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
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe0f1),
      marketId,
      accountId: SELLER_MEMBER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf0f1),
      marketId,
      accountId: SELLER_MEMBER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
    // The admin's active second factor, for the admin step-up of the switch and the moderation.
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
  }

  /** A fresh step-up proof of the admin session (n = 2) for one action (identity's verify route). */
  const prove = (actionKey: string) =>
    fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf100 + 2)}|${actionKey}`, clock.now());
  function sessionOf(population: 'customer' | 'admin' | 'seller', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId:
          population === 'customer' ? CUSTOMER : population === 'seller' ? SELLER_MEMBER : ADMIN,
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
  const customer = () => sessionOf('customer', 1);
  const admin = () => sessionOf('admin', 2);
  const seller = () => sessionOf('seller', 3);

  const asCustomer = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };

  const ownReview = {
    id: REVIEW,
    productId: PRODUCT,
    offerId: id<'Offer'>(0xe004),
    sellerId: id<'Seller'>(0xe005),
    rating: 5,
    title: 'Great',
    body: 'Fresh',
    locale: 'en-AU',
    anonymous: false,
    tags: ['fresh'],
    status: 'published',
    createdAt: START,
    editedAt: null,
    publishedAt: START,
    lastPurchaseAt: START,
    editableUntil: START.add({ hours: 24 }),
    photos: [] as { id: string; width: number; height: number }[],
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({});
  });
  afterAll(() => apps.close());

  describe('the moderator queue', () => {
    const REVIEW_ID = id<'ProductReview'>(0xe101);
    const base = '/reviews/admin/moderation';
    const asMod = (
      method: 'get' | 'post',
      path: string,
      headers: Record<string, string>,
      payload?: unknown,
    ) => {
      const req = http()
        [method](path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
      return payload === undefined ? req : req.send(payload as object);
    };

    it('reads the queue and one review, no-store, with a closed query', async () => {
      await boot();
      const session = admin();
      next = ok({
        tab: 'held',
        items: [],
        nextCursor: null,
        counts: { held: 0, reported: 0, actioned: 0 },
      });
      const page = await asMod('get', `${base}?tab=held&limit=10`, session);
      expect(page.status).toBe(200);
      expect(page.headers['cache-control']).toBe('no-store');
      expect(page.body).toEqual({
        tab: 'held',
        items: [],
        nextCursor: null,
        counts: { held: 0, reported: 0, actioned: 0 },
      });
      expect(calls[0]).toEqual({ name: 'queue', input: { tab: 'held', limit: 10 } });
      const stray = await asMod('get', `${base}?x=1`, session);
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'x', code: 'unknown-field' }] },
      });
      next = err({
        code: 'validation.failed',
        fields: [{ path: 'limit', code: 'range' }],
      });
      const bad = await asMod('get', `${base}?limit=abc`, session);
      expect(bad.status).toBe(400);
      expect(calls.at(-1)).toEqual({ name: 'queue', input: { limit: Number.NaN } });
      next = err({ code: 'reviews.not-found' });
      expect((await asMod('get', `${base}/${REVIEW_ID}`, session)).status).toBe(404);
      expect(calls.at(-1)).toEqual({ name: 'view-review', input: { reviewId: REVIEW_ID } });
    });

    it('refuses a customer and a signed-out caller', async () => {
      await boot();
      next = err({ code: 'access.unauthenticated' });
      const out = await asMod('get', base, {});
      expect(out.status).toBe(401);
      expect(out.body).toMatchObject({ code: 'access.unauthenticated' });
      next = err({ code: 'access.denied' });
      expect((await asMod('get', base, customer())).status).toBe(403);
    });

    it.each(['publish', 'hide', 'restore', 'remove'])(
      'asks %s for a fresh two-step proof and passes the closed body once it has one',
      async (action) => {
        await boot();
        const session = admin();
        const post = (payload: unknown = { reasonCode: 'spam' }) =>
          asMod('post', `${base}/${REVIEW_ID}/${action}`, session, payload);
        const refused = await post();
        expect(refused.status).toBe(403);
        expect(refused.body).toEqual({
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey: 'reviews.review.moderate' },
        });
        expect(calls).toEqual([]);
        prove('reviews.review.moderate');
        next = err({ code: 'reviews.not-moderatable' });
        expect((await post()).status).toBe(409);
        expect(calls).toEqual([
          {
            name: action === 'remove' ? 'remove' : 'moderate',
            input: { reviewId: REVIEW_ID, action, reasonCode: 'spam' },
          },
        ]);
        prove('reviews.review.moderate');
        const stray = await post({ reasonCode: 'spam', note: 'x' });
        expect(stray.status).toBe(400);
        expect(stray.body).toMatchObject({
          details: { fields: [{ path: 'note', code: 'unknown-field' }] },
        });
        expect(
          (
            await asMod(
              'post',
              `${base}/${REVIEW_ID}/${action}`,
              { cookie: session.cookie },
              { reasonCode: 'spam' },
            )
          ).status,
        ).toBe(403);
      },
    );

    it('dismisses reports with no proof', async () => {
      await boot();
      const session = admin();
      next = err({ code: 'reviews.not-found' });
      const gone = await asMod('post', `${base}/${REVIEW_ID}/dismiss-reports`, session, {
        reasonCode: 'duplicate',
      });
      expect(gone.status).toBe(404);
      expect(calls).toEqual([
        {
          name: 'moderate',
          input: { reviewId: REVIEW_ID, action: 'dismiss-reports', reasonCode: 'duplicate' },
        },
      ]);
    });
  });

  it('submits a review: 201 when created, 200 when only the purchase was recorded, passing the body', async () => {
    await boot();
    const session = customer();
    next = ok({ outcome: 'created', review: ownReview });
    const created = await asCustomer('post', '/reviews/products', session, {
      productId: PRODUCT,
      rating: 5,
      body: 'Fresh',
    });
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body).toMatchObject({ outcome: 'created', review: { id: REVIEW, rating: 5 } });
    expect(calls).toEqual([
      { name: 'submit', input: { productId: PRODUCT, rating: 5, body: 'Fresh' } },
    ]);
    next = ok({ outcome: 'purchase-recorded', review: ownReview });
    expect(
      (await asCustomer('post', '/reviews/products', session, { productId: PRODUCT, rating: 5 }))
        .status,
    ).toBe(200);
  });

  it('refuses a stray field, a missing CSRF token and an admin session on the buyer routes', async () => {
    await boot();
    const session = customer();
    const stray = await asCustomer('post', '/reviews/products', session, {
      productId: PRODUCT,
      rating: 5,
      status: 'published',
    });
    expect(stray.status).toBe(400);
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'status', code: 'unknown-field' }] },
    });
    expect(
      (
        await asCustomer(
          'post',
          '/reviews/products',
          { cookie: session.cookie },
          {
            productId: PRODUCT,
            rating: 5,
          },
        )
      ).status,
    ).toBe(403);
    next = err({ code: 'access.denied' });
    expect((await asCustomer('get', '/reviews/me', admin())).status).toBe(403);
    expect(calls.filter((c) => c.name === 'submit')).toEqual([]);
  });

  it('maps the refusals of the write routes to their statuses and bodies without any text', async () => {
    await boot();
    const session = customer();
    const submit = () =>
      asCustomer('post', '/reviews/products', session, { productId: PRODUCT, rating: 5 });
    for (const [refusal, status] of [
      ['reviews.disabled', 404],
      ['reviews.not-eligible', 403],
      ['reviews.own-store', 403],
      ['reviews.window-closed', 409],
      ['reviews.already-reviewed', 409],
      ['reviews.rate-limited', 429],
      ['reviews.unavailable', 503],
    ] as const) {
      next = err({ code: refusal });
      const res = await submit();
      expect(res.status).toBe(status);
      expect(res.body).toEqual({ statusCode: status, code: refusal });
    }
    next = err({ code: 'validation.failed', fields: [{ path: 'rating', code: 'range' }] });
    const invalid = await submit();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'rating', code: 'range' }] },
    });
  });

  it('edits, deletes and rates through the path ids', async () => {
    await boot();
    const session = customer();
    next = ok(ownReview);
    const edited = await asCustomer('patch', `/reviews/products/${REVIEW}`, session, { rating: 4 });
    expect(edited.status).toBe(200);
    next = ok({ id: REVIEW, status: 'deleted-by-author' });
    const deleted = await asCustomer('delete', `/reviews/products/${REVIEW}`, session);
    expect(deleted.status).toBe(200);
    expect(deleted.body).toEqual({ id: REVIEW, status: 'deleted-by-author' });
    next = ok({
      id: id<'SellerRating'>(0xe006),
      sellerOrderId: SELLER_ORDER,
      sellerId: id<'Seller'>(0xe005),
      satisfaction: 5,
      asDescribed: true,
      arrivedOk: true,
      reasonCode: null,
      status: 'published',
      createdAt: START,
    });
    const rated = await asCustomer(
      'post',
      `/reviews/seller-orders/${SELLER_ORDER}/rating`,
      session,
      { satisfaction: 5, asDescribed: true, arrivedOk: true },
    );
    expect(rated.status).toBe(201);
    expect(calls).toEqual([
      { name: 'edit', input: { rating: 4, reviewId: REVIEW } },
      { name: 'delete', input: { reviewId: REVIEW } },
      {
        name: 'rate',
        input: { satisfaction: 5, asDescribed: true, arrivedOk: true, sellerOrderId: SELLER_ORDER },
      },
    ]);
    next = err({ code: 'reviews.not-found' });
    expect(
      (await asCustomer('patch', `/reviews/products/${REVIEW}`, session, { rating: 4 })).status,
    ).toBe(404);
    next = err({ code: 'reviews.edit-window-closed' });
    expect(
      (await asCustomer('patch', `/reviews/products/${REVIEW}`, session, { rating: 4 })).status,
    ).toBe(409);
    next = err({ code: 'reviews.already-rated' });
    expect(
      (
        await asCustomer('post', `/reviews/seller-orders/${SELLER_ORDER}/rating`, session, {
          satisfaction: 5,
          asDescribed: true,
          arrivedOk: true,
        })
      ).status,
    ).toBe(409);
  });

  it('reports a review as a buyer through the public id (200), passing only the reason', async () => {
    await boot();
    const session = customer();
    const PUBLIC = '6f1e2d3c-4b5a-4987-8a6b-5c4d3e2f1a0b';
    next = ok({ reported: true });
    const reported = await asCustomer('post', `/reviews/products/${PUBLIC}/report`, session, {
      reasonCode: 'fake',
    });
    expect(reported.status).toBe(200);
    expect(reported.body).toEqual({ reported: true });
    expect(reported.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([
      { name: 'buyer-report', input: { reasonCode: 'fake', reviewId: PUBLIC } },
    ]);
    const stray = await asCustomer('post', `/reviews/products/${PUBLIC}/report`, session, {
      reasonCode: 'fake',
      reviewId: REVIEW,
    });
    expect(stray.status).toBe(400);
    next = err({ code: 'reviews.own-review' });
    expect(
      (
        await asCustomer('post', `/reviews/products/${PUBLIC}/report`, session, {
          reasonCode: 'abusive',
        })
      ).status,
    ).toBe(403);
    next = err({ code: 'reviews.rate-limited' });
    expect(
      (
        await asCustomer('post', `/reviews/products/${PUBLIC}/report`, session, {
          reasonCode: 'abusive',
        })
      ).status,
    ).toBe(429);
    expect(calls).toHaveLength(3);
  });

  it('serves the buyer lists with no-store', async () => {
    await boot();
    const session = customer();
    next = ok({
      products: [
        {
          productId: PRODUCT,
          offerId: id<'Offer'>(0xe004),
          sellerId: id<'Seller'>(0xe005),
          sellerOrderId: SELLER_ORDER,
          deliveredAt: START,
          windowEndsAt: START.add({ hours: 24 }),
        },
      ],
      sellerOrders: [],
      quickTags: { offered: ['fresh', 'damaged'], max: 3 },
      photos: { max: 3 },
    });
    const todo = await asCustomer('get', '/reviews/me/to-review', session);
    expect(todo.status).toBe(200);
    expect(todo.headers['cache-control']).toBe('no-store');
    expect((todo.body as { products: unknown[] }).products).toHaveLength(1);
    expect(todo.body).toMatchObject({
      quickTags: { offered: ['fresh', 'damaged'], max: 3 },
      photos: { max: 3 },
    });
    next = ok({ reviews: [ownReview], sellerRatings: [] });
    const mine = await asCustomer('get', '/reviews/me', session);
    expect(mine.status).toBe(200);
    expect((mine.body as { reviews: unknown[] }).reviews).toHaveLength(1);
    next = err({ code: 'reviews.disabled' });
    expect((await asCustomer('get', '/reviews/me', session)).status).toBe(404);
  });

  it('serves the public reads to a visitor without a session, with a closed query', async () => {
    await boot();
    next = ok({
      reviews: [
        {
          id: REVIEW,
          rating: 5,
          title: 'Great',
          body: 'Fresh',
          locale: 'en-AU',
          author: { kind: 'verified-buyer' },
          boughtFrom: { offerId: id<'Offer'>(0xe004), sellerId: id<'Seller'>(0xe005) },
          publishedOn: '2026-10-25',
          editedOn: null,
          tags: ['fresh'],
          photos: [{ id: PHOTO, width: 1280, height: 960 }],
        },
      ],
      nextCursor: null,
    });
    const page = await http()
      .get(`/reviews/products/${PRODUCT}?stars=5&tag=fresh&photos=with`)
      .set({ 'x-market-id': code });
    expect(page.status).toBe(200);
    expect(JSON.stringify(page.body)).not.toMatch(/accountId|email|orderId/i);
    expect((page.body as { reviews: object[] }).reviews[0]).toMatchObject({
      publishedOn: '2026-10-25',
      editedOn: null,
      tags: ['fresh'],
      photos: [{ id: PHOTO, width: 1280, height: 960 }],
    });
    expect(JSON.stringify(page.body)).not.toContain('publishedAt');
    expect(calls).toEqual([
      {
        name: 'list-product-reviews',
        input: {
          productId: PRODUCT,
          stars: '5',
          sort: undefined,
          cursor: undefined,
          tag: 'fresh',
          photos: 'with',
        },
      },
    ]);
    next = ok({
      productId: PRODUCT,
      count: 2,
      averageTimes100: 450,
      histogram: [0, 0, 0, 1, 1],
      shown: true,
      reportReasons: ['abusive'],
      tagCounts: [{ tag: 'fresh', count: 2 }],
      quickTags: ['fresh', 'damaged'],
      photos: {
        uploads: 3,
        reviewsWithPhotos: 1,
        strip: [{ id: PHOTO, reviewId: REVIEW, width: 1280, height: 960 }],
      },
    });
    const summary = await http()
      .get(`/reviews/products/${PRODUCT}/summary`)
      .set({ 'x-market-id': code });
    expect(summary.status).toBe(200);
    expect(summary.body).toMatchObject({
      count: 2,
      averageTimes100: 450,
      shown: true,
      reportReasons: ['abusive'],
      tagCounts: [{ tag: 'fresh', count: 2 }],
      quickTags: ['fresh', 'damaged'],
      photos: {
        uploads: 3,
        reviewsWithPhotos: 1,
        strip: [{ id: PHOTO, reviewId: REVIEW, width: 1280, height: 960 }],
      },
    });
    next = ok({
      sellerId: id<'Seller'>(0xe005),
      count: 4,
      minimumCount: 3,
      meetsMinimum: true,
      averageTimes100: 400,
      histogram: [0, 0, 1, 2, 1],
      satisfiedBps: 7500,
      asDescribedBps: 10000,
      arrivedOkBps: 10000,
    });
    const seller = await http()
      .get(`/reviews/sellers/${id<'Seller'>(0xe005)}/summary`)
      .set({ 'x-market-id': code });
    expect(seller.status).toBe(200);
    expect(seller.body).toMatchObject({ count: 4, meetsMinimum: true });
    const typo = await http()
      .get(`/reviews/products/${PRODUCT}?page=2`)
      .set({ 'x-market-id': code });
    expect(typo.status).toBe(400);
    next = err({ code: 'reviews.disabled' });
    expect(
      (await http().get(`/reviews/products/${PRODUCT}/summary`).set({ 'x-market-id': code }))
        .status,
    ).toBe(404);
  });

  describe('the photo routes', () => {
    const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0x00]);
    const withPhoto = {
      ...ownReview,
      status: 'held',
      photos: [{ id: PHOTO, width: 1280, height: 960 }],
    };

    it('takes a photo as a large JSON body for a buyer session with CSRF, and answers the review', async () => {
      await boot();
      const session = customer();
      // About 2.7 MB of base64: far past the 64 KiB of the ordinary JSON routes.
      const data = Buffer.alloc(2 * 1024 * 1024, 7).toString('base64');
      next = ok(withPhoto);
      const made = await asCustomer('post', `/reviews/products/${REVIEW}/photos`, session, {
        data,
      });
      expect(made.status).toBe(201);
      expect(made.headers['cache-control']).toBe('no-store');
      expect(made.body).toMatchObject({
        id: REVIEW,
        status: 'held',
        photos: [{ id: PHOTO, width: 1280, height: 960 }],
      });
      expect(calls).toEqual([{ name: 'add-photo', input: { reviewId: REVIEW, body: { data } } }]);
    });

    it('refuses an upload without CSRF, with a stray field, and maps the file refusals', async () => {
      await boot();
      const session = customer();
      const path = `/reviews/products/${REVIEW}/photos`;
      // Without the CSRF header the large body is not read: the small parser refuses it first.
      const big = Buffer.alloc(200 * 1024, 7).toString('base64');
      expect(
        (await asCustomer('post', path, { cookie: session.cookie }, { data: big })).status,
      ).toBe(413);
      const data = Buffer.from('picture').toString('base64');
      expect((await asCustomer('post', path, { cookie: session.cookie }, { data })).status).toBe(
        403,
      );
      const extra = await asCustomer('post', path, session, { data, alt: 'x' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'alt', code: 'unknown-field' }] },
      });
      expect(calls).toEqual([]);
      for (const [code, status] of [
        ['file.too-large', 413],
        ['file.unsupported-type', 415],
        ['file.infected', 422],
        ['file.scan-unavailable', 503],
        ['reviews.photo-limit', 409],
        ['reviews.photos-disabled', 404],
      ] as const) {
        next = err({ code });
        const refused = await asCustomer('post', path, session, { data });
        expect(refused.status).toBe(status);
        expect(refused.body).toMatchObject({ code });
      }
      next = err({ code: 'reviews.unavailable', retryAfterSeconds: 3 });
      const busy = await asCustomer('post', path, session, { data });
      expect(busy.status).toBe(503);
      expect(busy.headers['retry-after']).toBe('3');
    });

    it('takes a photo off and serves the author their own rendition, never cached', async () => {
      await boot();
      const session = customer();
      next = ok(ownReview);
      const removed = await asCustomer(
        'delete',
        `/reviews/products/${REVIEW}/photos/${PHOTO}`,
        session,
      );
      expect(removed.status).toBe(200);
      expect(removed.body).toMatchObject({ id: REVIEW, photos: [] });
      next = ok({ bytes: JPEG, contentType: 'image/jpeg' });
      const file = await asCustomer('get', `/reviews/me/photos/${PHOTO}/thumb`, session);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(file.headers['cache-control']).toBe('private, no-store');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['content-security-policy']).toContain('sandbox');
      expect(calls).toEqual([
        { name: 'remove-own-photo', input: { reviewId: REVIEW, photoId: PHOTO } },
        { name: 'read-own-photo', input: { photoId: PHOTO, size: 'thumb' } },
      ]);
    });

    it('serves a public photo without a session, cacheable for minutes and never setting a cookie', async () => {
      await boot();
      next = ok({ bytes: JPEG, contentType: 'image/jpeg' });
      const file = await http().get(`/reviews/public-photos/${code}/${PHOTO}/large`);
      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toBe('image/jpeg');
      expect(file.headers['cache-control']).toBe('public, max-age=300, s-maxage=300');
      expect(file.headers['cross-origin-resource-policy']).toBe('cross-origin');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      expect(file.headers['set-cookie']).toBeUndefined();
      expect(Buffer.from(file.body as Buffer)).toEqual(JPEG);
      next = err({ code: 'reviews.not-found' });
      const gone = await http().get(`/reviews/public-photos/${code}/${PHOTO}/large`);
      expect(gone.status).toBe(404);
      expect(gone.headers['cache-control']).toBe('no-store');
      expect(calls).toEqual([
        { name: 'read-public-photo', input: { photoId: PHOTO, size: 'large' } },
        { name: 'read-public-photo', input: { photoId: PHOTO, size: 'large' } },
      ]);
    });

    it('lets a moderator see a photo, and take one off only behind a fresh two-step proof', async () => {
      await boot();
      const session = admin();
      const headers = { 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session };
      next = ok({ bytes: JPEG, contentType: 'image/jpeg' });
      const file = await http().get(`/reviews/admin/moderation/photos/${PHOTO}/large`).set(headers);
      expect(file.status).toBe(200);
      expect(file.headers['cache-control']).toBe('private, no-store');
      const path = `/reviews/admin/moderation/${REVIEW}/photos/${PHOTO}/remove`;
      const unproved = await http().post(path).set(headers).send({ reasonCode: 'offensive' });
      expect(unproved.status).toBe(403);
      expect(unproved.body).toMatchObject({
        code: 'second-factor.required',
        details: { actionKey: 'reviews.review.moderate' },
      });
      prove('reviews.review.moderate');
      const stray = await http().post(path).set(headers).send({ reasonCode: 'offensive', x: 1 });
      expect(stray.status).toBe(400);
      expect(calls).toEqual([{ name: 'read-mod-photo', input: { photoId: PHOTO, size: 'large' } }]);
    });
  });

  describe('the seller routes', () => {
    const view = {
      id: REVIEW,
      productId: PRODUCT,
      offerId: id<'Offer'>(0xe004),
      orderRef: SELLER_ORDER,
      rating: 2,
      title: null,
      body: 'Late',
      locale: 'en',
      publishedAt: START,
      reply: null,
    };
    const asSeller = (
      method: 'get' | 'post' | 'patch' | 'delete',
      path: string,
      headers: Record<string, string>,
      payload?: unknown,
    ) => {
      const req = http()
        [method](path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...headers });
      return payload === undefined ? req : req.send(payload as object);
    };

    it('lists with a closed query and no-store, never carrying a buyer', async () => {
      await boot();
      next = ok({ items: [view], nextCursor: null });
      const listed = await asSeller('get', '/reviews/seller', seller());
      expect(listed.status).toBe(200);
      expect(listed.headers['cache-control']).toBe('no-store');
      expect(listed.body).toMatchObject({ items: [{ id: REVIEW, orderRef: SELLER_ORDER }] });
      expect((await asSeller('get', '/reviews/seller?stray=1', seller())).status).toBe(400);
      expect(calls.map((c) => c.name)).toEqual(['seller-list']);
    });

    it('replies (201), edits (200) and reports (201) through the path id, passing only the body', async () => {
      await boot();
      const session = seller();
      next = ok(view);
      const created = await asSeller('post', `/reviews/seller/${REVIEW}/reply`, session, {
        body: 'Sorry',
      });
      expect(created.status).toBe(201);
      const edited = await asSeller('patch', `/reviews/seller/${REVIEW}/reply`, session, {
        body: 'Sorry again',
      });
      expect(edited.status).toBe(200);
      next = ok({ reported: true });
      const reported = await asSeller('post', `/reviews/seller/${REVIEW}/report`, session, {
        reasonCode: 'abusive',
      });
      expect(reported.status).toBe(201);
      expect(reported.body).toEqual({ reported: true });
      expect(calls).toEqual([
        { name: 'seller-reply', input: { body: 'Sorry', reviewId: REVIEW } },
        { name: 'seller-edit-reply', input: { body: 'Sorry again', reviewId: REVIEW } },
        { name: 'seller-report', input: { reasonCode: 'abusive', reviewId: REVIEW } },
      ]);
    });

    it('reads the statistics with a closed query and no-store', async () => {
      await boot();
      const stats = {
        windows: [{ days: 30, reviews: 0, averageHundredths: null }],
        answers: {
          days: 90,
          reviews: 0,
          answered: 0,
          answeredBasisPoints: null,
          averageReplySeconds: null,
        },
        arrival: {
          days: 90,
          answers: 0,
          minimumAnswers: 10,
          shown: false,
          okBasisPoints: null,
          reasons: [],
        },
      };
      next = ok(stats);
      const read = await asSeller('get', '/reviews/seller/stats', seller());
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toEqual(stats);
      expect((await asSeller('get', '/reviews/seller/stats?sellerId=x', seller())).status).toBe(
        400,
      );
      expect(calls.map((c) => c.name)).toEqual(['seller-stats']);
    });

    it('saves, lists, changes and deletes reply texts through the path id and a closed body', async () => {
      await boot();
      const session = seller();
      const TEMPLATE = id<'ReplyTemplate'>(0xe0b1);
      const saved = {
        id: TEMPLATE,
        name: 'Thanks',
        body: 'Thank you!',
        createdAt: START,
        updatedAt: START,
      };
      next = ok([saved]);
      const listed = await asSeller('get', '/reviews/seller/reply-templates', session);
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ items: [{ id: TEMPLATE, name: 'Thanks' }], max: 20 });
      next = ok(saved);
      const created = await asSeller('post', '/reviews/seller/reply-templates', session, {
        name: 'Thanks',
        body: 'Thank you!',
      });
      expect(created.status).toBe(201);
      const edited = await asSeller(
        'patch',
        `/reviews/seller/reply-templates/${TEMPLATE}`,
        session,
        {
          name: 'Thanks',
          body: 'Thank you!',
        },
      );
      expect(edited.status).toBe(200);
      next = ok({ deleted: true });
      const deleted = await asSeller(
        'delete',
        `/reviews/seller/reply-templates/${TEMPLATE}`,
        session,
      );
      expect(deleted.status).toBe(200);
      expect(deleted.body).toEqual({ deleted: true });
      const stray = await asSeller('post', '/reviews/seller/reply-templates', session, {
        name: 'x',
        body: 'y',
        sellerId: id<'Seller'>(0xbad),
      });
      expect(stray.status).toBe(400);
      next = err({ code: 'reviews.template-limit' });
      const full = await asSeller('post', '/reviews/seller/reply-templates', session, {
        name: 'x',
        body: 'secret words',
      });
      expect(full.status).toBe(409);
      expect(JSON.stringify(full.body)).not.toContain('secret words');
      expect(calls.map((c) => c.name)).toEqual([
        'template-list',
        'template-create',
        'template-edit',
        'template-delete',
        'template-create',
      ]);
      expect(calls[2]).toEqual({
        name: 'template-edit',
        input: { name: 'Thanks', body: 'Thank you!', templateId: TEMPLATE },
      });
    });

    it('cannot be told the seller or the review state: a stray field, no CSRF, a buyer or an admin session', async () => {
      await boot();
      const session = seller();
      const stray = await asSeller('post', `/reviews/seller/${REVIEW}/reply`, session, {
        body: 'x',
        sellerId: id<'Seller'>(0xbad),
      });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
      });
      expect(
        (
          await asSeller(
            'post',
            `/reviews/seller/${REVIEW}/reply`,
            { cookie: session.cookie },
            { body: 'x' },
          )
        ).status,
      ).toBe(403);
      // The session decides who the caller is; the use case then refuses another population
      // (its own unit test), and the route answers that refusal as 403.
      next = err({ code: 'access.denied' });
      for (const other of [customer(), admin()]) {
        expect((await asSeller('get', '/reviews/seller', other)).status).toBe(403);
      }
      expect(calls.map((c) => c.name)).toEqual(['seller-list', 'seller-list']);
    });

    it('maps the seller refusals to their statuses without any text', async () => {
      await boot();
      const session = seller();
      for (const [error, status] of [
        [{ code: 'reviews.already-replied' }, 409],
        [{ code: 'reviews.edit-window-closed' }, 409],
        [{ code: 'reviews.not-found' }, 404],
        [{ code: 'reviews.disabled' }, 404],
        [{ code: 'access.denied' }, 403],
      ] as const) {
        next = err(error);
        const refused = await asSeller('post', `/reviews/seller/${REVIEW}/reply`, session, {
          body: 'secret words',
        });
        expect(refused.status).toBe(status);
        expect(JSON.stringify(refused.body)).not.toContain('secret words');
      }
    });
  });

  it('refuses a visitor on a buyer route', async () => {
    await boot();
    next = err({ code: 'access.unauthenticated' });
    const res = await http().get('/reviews/me').set({ 'x-market-id': code });
    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'access.unauthenticated' });
  });
});
