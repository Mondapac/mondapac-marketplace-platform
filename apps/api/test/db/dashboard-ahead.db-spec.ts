import { err, Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { PrismaCertificatesEndingReader } from '../../src/modules/certification/infrastructure/prisma-certificates-ending.reader';
import {
  moveTo,
  openPayout,
  type PayoutState,
} from '../../src/modules/commission-payouts/domain/payout';
import { PrismaMoneyToSellersReader } from '../../src/modules/commission-payouts/infrastructure/prisma-money-to-sellers.reader';
import { PrismaPayoutRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout.repository';
import { PrismaCampaignsAheadReader } from '../../src/modules/marketing/infrastructure/prisma-campaigns-ahead.reader';
import { PrismaDiscountUseReader } from '../../src/modules/promotions/infrastructure/prisma-discount-use.reader';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, randomUUID, type Persistence } from './persistence-support';

// The reads of `GET dashboard/admin/ahead` (dashboard plan PR 3) on PostgreSQL, as the application
// role, for both Market fixtures: which rows count and which do not, on each side of every limit.
// The readers read the whole Market and other files write the same tables at the same time, so the
// rows live in 2090 and are written and read in one unit that is rolled back.

const NOW = Temporal.Instant.from('2090-01-10T03:00:00Z');
const UNTIL = Temporal.Instant.from('2090-01-16T14:00:00Z');
const MS = { milliseconds: 1 } as const;
const QUERY = { now: NOW, until: UNTIL, limit: 7 };
const LONG_AGO = NOW.subtract({ hours: 24 * 90 });
const LATER = UNTIL.add({ hours: 24 * 90 });
const date = (instant: Temporal.Instant) => new Date(instant.epochMilliseconds);

describe.each(TEST_MARKETS)('dashboard ahead reads in market %s (database)', (code) => {
  const market = marketOf(code);
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  const row = { marketId: market.marketId, tenantId: market.tenantId };
  const by = randomUUID();

  beforeAll(() => {
    db = createPersistence();
  });
  afterAll(() => db.close());

  /** Runs `work` in a read-write unit and rolls all of it back. */
  async function rolledBack<T>(work: () => Promise<T>): Promise<T> {
    let value: { readonly of: T } | undefined;
    await db.unitOfWork.run(market, async () => {
      value = { of: await work() };
      return err('rolled back');
    });
    if (value === undefined) throw new Error('the unit did not run');
    return value.of;
  }

  it('sums the payouts on their way and those paid since, in the one currency', async () => {
    const payouts = new PrismaPayoutRepository(db.service);
    const reader = new PrismaMoneyToSellersReader(db.service);
    // Codes no other file uses, so the rows of other files never count.
    const MINE = 'XTS';
    const since = NOW.subtract({ hours: 168 });
    const payout = async (
      amount: bigint,
      path: readonly PayoutState[],
      at: Temporal.Instant,
      currency = MINE,
    ) => {
      const items = [{ sellerOrderId: ids.next<'SellerOrder'>(), amount }];
      let current = openPayout({
        id: ids.next<'Payout'>(),
        sellerId: ids.next<'Seller'>(),
        currency,
        items,
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: 1n,
        slotAt: LONG_AGO,
        now: LONG_AGO,
      });
      await payouts.insert(market, current, items);
      for (const state of path) {
        const next = moveTo(current, state, at, {
          ...(state === 'instructed' ? { transferExecutionId: randomUUID() } : {}),
          ...(state === 'failed' ? { outcomeCode: 'transfer-failed' } : {}),
        });
        expect(await payouts.change(market, current, next)).toBe(true);
        current = next;
      }
    };
    const found = await rolledBack(async () => {
      await payout(100n, ['instructed'], LONG_AGO); // on its way, however long ago
      await payout(20n, ['instructed'], NOW);
      await payout(1000n, ['instructed'], NOW, 'XXX'); // another currency
      await payout(3000n, ['instructed', 'failed'], NOW);
      await payout(7n, ['instructed', 'paid'], since); // the first moment counts
      await payout(50n, ['instructed', 'paid'], NOW);
      await payout(9000n, ['instructed', 'paid'], since.subtract(MS)); // just too early
      await payout(9000n, ['instructed', 'paid'], NOW, 'XXX');
      return {
        onItsWay: await reader.onItsWay(market, MINE),
        paid: await reader.paidSince(market, MINE, since),
        none: await reader.onItsWay(market, 'XBA'),
      };
    });
    expect(found).toEqual({
      onItsWay: { amount: 120n, payouts: 2 },
      paid: { amount: 57n, payouts: 2 },
      none: { amount: 0n, payouts: 0 },
    });
  });

  it('reads when the run looks at the sellers next, with when it last did', async () => {
    const reader = new PrismaMoneyToSellersReader(db.service);
    const slot = NOW.add({ hours: 40 });
    const found = await rolledBack(async () => {
      const none = await reader.firstLookAfter(market, NOW);
      for (const nextSlotAt of [
        null, // not worked out yet
        NOW.subtract(MS), // already past
        slot,
        slot,
        slot.add({ hours: 2 }),
        slot.add({ hours: 8 }), // the next day
      ]) {
        await db.service.tx(market).commissionPayoutsPayoutScheduleCursor.create({
          data: {
            ...row,
            sellerId: ids.next(),
            lastSlotAt: date(LONG_AGO),
            nextSlotAt: nextSlotAt && date(nextSlotAt),
            evaluatedAt: nextSlotAt && date(LONG_AGO),
            updatedAt: date(LONG_AGO),
            version: 1,
          },
        });
      }
      return {
        none,
        next: (await reader.firstLookAfter(market, NOW))?.toString(),
        after: (await reader.firstLookAfter(market, slot))?.toString(),
        sellers: await reader.sellersLookedAt(market, NOW, slot.add({ hours: 8 })),
        looks: await reader.looksBetween(market, slot, slot.add({ hours: 2 })),
      };
    });
    expect(found).toEqual({
      none: null,
      next: slot.toString(),
      after: slot.add({ hours: 2 }).toString(),
      sellers: 3,
      looks: [
        { at: slot, evaluatedAt: LONG_AGO, sellers: 2 },
        { at: slot.add({ hours: 2 }), evaluatedAt: LONG_AGO, sellers: 1 },
      ],
    });
  });

  it('lists the planned campaigns that start or end and the scheduled sends', async () => {
    const reader = new PrismaCampaignsAheadReader(db.service);
    const found = await rolledBack(async () => {
      const tx = db.service.tx(market);
      const campaign = async (
        name: string,
        startsAt: Temporal.Instant,
        endsAt: Temporal.Instant,
        status = 'PLANNED',
      ) => {
        const id = ids.next<'Campaign'>();
        await tx.marketingCampaign.create({
          data: {
            ...row,
            id,
            name,
            goal: 'NEW_BUYERS',
            kind: 'PLATFORM',
            startsAt: date(startsAt),
            endsAt: date(endsAt),
            currency: 'XTS',
            zones: [],
            status,
            version: 1,
            createdByAccountId: by,
            createdAt: date(LONG_AGO),
            updatedAt: date(LONG_AGO),
          },
        });
        return id;
      };
      const send = async (
        campaignId: string,
        sendAt: Temporal.Instant,
        status = 'SCHEDULED',
        channel = 'email',
        countedMode = 'live',
      ) => {
        const linkId = ids.next();
        await tx.marketingCampaignLink.create({
          data: {
            ...row,
            id: linkId,
            campaignId,
            slug: `a-${linkId}`,
            label: 'A',
            path: '/',
            active: true,
            version: 1,
            createdByAccountId: by,
            createdAt: date(LONG_AGO),
            updatedAt: date(LONG_AGO),
          },
        });
        await tx.marketingCampaignEmail.create({
          data: {
            ...row,
            id: ids.next(),
            campaignId,
            channel,
            kind: 'news',
            texts: {},
            linkId,
            status,
            version: 1,
            contentVersion: 1,
            countedMode,
            countedContentVersion: 1,
            countedAudience: 1,
            countedAt: date(LONG_AGO),
            sampleContentVersion: 1,
            sampleLinkPath: '/',
            sampleAt: date(LONG_AGO),
            sendAt: date(sendAt),
            sendBy: date(sendAt.add({ hours: 5 })),
            audienceLimit: 10,
            scheduledByAccountId: by,
            lastEditedByAccountId: by,
            createdByAccountId: by,
            createdAt: date(LONG_AGO),
            updatedAt: date(LONG_AGO),
          },
        });
      };
      const inside = NOW.add({ hours: 5 });
      const running = await campaign('Ends at midnight', LONG_AGO, UNTIL);
      await campaign('Starts', inside, LATER);
      await campaign('Starts too late', UNTIL, LATER);
      await campaign('Started now', NOW, LATER);
      await campaign('Ended now', LONG_AGO, NOW);
      const draft = await campaign('Draft', inside, UNTIL, 'DRAFT');
      await send(running, inside.add(MS));
      await send(running, inside.add({ hours: 1 }), 'SCHEDULED', 'push');
      await send(running, inside, 'AWAITING_APPROVAL');
      await send(running, inside, 'SCHEDULED', 'email', 'test');
      await send(running, NOW);
      await send(running, UNTIL);
      await send(draft, inside);
      return {
        all: await reader.campaignsAhead(market, QUERY, ['email', 'push']),
        noEmail: await reader.campaignsAhead(market, QUERY, ['push']),
        first: await reader.campaignsAhead(market, { ...QUERY, limit: 1 }, ['email', 'push']),
      };
    });
    const brief = found.all.items.map(({ kind, name, at }) => [kind, name, at.toString()]);
    expect(brief).toEqual([
      ['campaign-starts', 'Starts', '2090-01-10T08:00:00Z'],
      ['campaign-email', 'Ends at midnight', '2090-01-10T08:00:00.001Z'],
      ['campaign-push', 'Ends at midnight', '2090-01-10T09:00:00Z'],
      ['campaign-ends', 'Ends at midnight', UNTIL.toString()],
    ]);
    expect(found.all.total).toBe(4);
    expect(found.noEmail.items.map((item) => item.kind)).toEqual([
      'campaign-starts',
      'campaign-push',
      'campaign-ends',
    ]);
    expect(found.first.items.map((item) => item.name)).toEqual(['Starts']);
    expect(found.first.total).toBe(4);
  });

  it("lists the platform's live promotions and coupons only", async () => {
    const reader = new PrismaDiscountUseReader(db.service);
    const found = await rolledBack(async () => {
      const promotion = async (
        name: string,
        startsAt: Temporal.Instant,
        endsAt: Temporal.Instant | null,
        change: { type?: string; status?: string; testMode?: boolean; sellerId?: string } = {},
      ) => {
        const id = ids.next();
        const type =
          change.sellerId === undefined ? (change.type ?? 'CART_DISCOUNT') : 'SELLER_SALE';
        await db.service.tx(market).promotionsPromotion.create({
          data: {
            ...row,
            id,
            type,
            status: change.status ?? 'ACTIVE',
            pausedBy: change.status === 'PAUSED' ? 'ADMIN' : null,
            name,
            funding: change.sellerId === undefined ? 'PLATFORM' : 'SELLER',
            ownerSellerId: change.sellerId ?? null,
            combinable: true,
            code: type === 'CART_CODE' ? `T${id.replace(/-/g, '').slice(-12).toUpperCase()}` : null,
            startsAt: date(startsAt),
            endsAt: endsAt && date(endsAt),
            testMode: change.testMode ?? false,
            specialCampaign: false,
            priorApproved: false,
            currency: 'XTS',
            rewardKind: 'FIXED',
            rewardAmountMinor: 5n,
            budgetMinor: 1000n,
            createdByAccountId: by,
            createdAt: date(LONG_AGO),
            updatedAt: date(LONG_AGO),
          },
        });
      };
      const inside = NOW.add({ hours: 5 });
      await promotion('Both', inside, inside.add({ hours: 3 }));
      await promotion('Code ends', LONG_AGO, UNTIL, { type: 'CART_CODE' });
      await promotion('Coupon starts', inside.add({ hours: 1 }), null, { type: 'BATCH_CODE' });
      await promotion('No end', LONG_AGO, null);
      await promotion('Later', UNTIL, UNTIL.add(MS));
      await promotion('Paused', inside, UNTIL, { status: 'PAUSED' });
      await promotion('Test', inside, UNTIL, { testMode: true });
      await promotion('Seller', inside, UNTIL, { sellerId: randomUUID() });
      return reader.platformPromotionsAhead(market, QUERY);
    });
    expect(found.items.map(({ kind, name }) => [kind, name])).toEqual([
      ['promotion-starts', 'Both'],
      ['coupon-starts', 'Coupon starts'],
      ['promotion-ends', 'Both'],
      ['coupon-ends', 'Code ends'],
    ]);
    expect(found.total).toBe(4);
    // Never the code of a coupon, or anything else of the promotion.
    expect(Object.keys(found.items[0]!).sort()).toEqual([
      'at',
      'ends',
      'kind',
      'name',
      'promotionId',
    ]);
  });

  it('counts the approved seller certificates by the instant they end at', async () => {
    const reader = new PrismaCertificatesEndingReader(db.service);
    const first = NOW.add({ hours: 11 });
    const found = await rolledBack(async () => {
      const tx = db.service.tx(market);
      const typeId = ids.next();
      const typeRevisionId = ids.next();
      const createdAt = date(LONG_AGO);
      await tx.certificationType.create({
        data: {
          ...row,
          id: typeId,
          code: `t-${typeId.slice(-12)}`,
          verificationMode: 'THIRD_PARTY_DOCUMENT',
          status: 'active',
          version: 1,
          createdAt,
        },
      });
      await tx.certificationTypeRevision.create({
        data: {
          ...row,
          id: typeRevisionId,
          typeId,
          revisionNo: 1,
          verificationMode: 'THIRD_PARTY_DOCUMENT',
          requiresIssuerRegistry: true,
          requiresDocument: true,
          requiresExpiry: true,
          defaultBasis: 'SELLER_REQUIRED',
          autoApproveSelfDeclaration: false,
          badgeIconKey: 'halal',
          authorAccountId: by,
          createdAt,
        },
      });
      const certificate = async (endsAt: Temporal.Instant, status = 'approved') => {
        const [id, submissionId, sellerId] = [ids.next(), ids.next(), ids.next()];
        await tx.certificationSellerCertification.create({
          data: {
            ...row,
            id,
            sellerId,
            typeId,
            status,
            statusChangedAt: createdAt,
            lastChangedAt: createdAt,
            version: 1,
            createdAt,
          },
        });
        await tx.certificationSellerCertificationSubmission.create({
          data: {
            ...row,
            id: submissionId,
            sellerCertificationId: id,
            sellerId,
            typeId,
            typeRevisionId,
            submissionNo: 1,
            kind: 'initial',
            contentSchemaVersion: 1,
            contentHash: `hmac-sha256:${'0'.repeat(64)}`,
            submittedZone: 'Etc/UTC',
            submittedAt: createdAt,
            submittedByAccountId: by,
          },
        });
        await tx.certificationSellerCertification.updateMany({
          where: { marketId: market.marketId, id },
          data: { approvedSubmissionId: submissionId, approvedBoundaryAt: date(endsAt) },
        });
      };
      await certificate(first);
      await certificate(first);
      await certificate(UNTIL); // the end of the last day
      await certificate(NOW); // ended already
      await certificate(UNTIL.add(MS));
      await certificate(first, 'revoked');
      return reader.endingSellerCertificates(market, QUERY);
    });
    expect(found.map(({ at, count }) => [at.toString(), count])).toEqual([
      [first.toString(), 2],
      [UNTIL.toString(), 1],
    ]);
  });
});
