import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingAudit } from '../../../../../test/support/certification-review-fakes';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_DETAILS_VIEW, SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { mapStatusOf } from '../../domain/seller-map';
import {
  SellerAccountAccessRefused,
  type SellerAccessNow,
} from '../ports/seller-account-directory';
import type { SellerMapReader, SellerMapRevision } from '../ports/seller-map.reader';
import { MarketConfigSellerFormats } from '../../infrastructure/market-config-seller-formats';
import { OpenSellerMapPostcode } from './open-seller-map-postcode.use-case';
import { SellerMapSellers } from './seller-map-sellers.use-case';

// The seller map's reads in `sellers` (seller map PR 2, ADR-0074 decisions 1 and 7) on both Market
// fixtures: which postcode counts for which seller, the keys, and the audit row without which no name
// leaves. The SQL is covered by test/db/seller-map.db-spec.ts.

const NOW = Temporal.Instant.from('2026-12-20T00:00:00Z');
const APPROVED_AT = Temporal.Instant.from('2026-11-01T00:00:00Z');
const SUBMITTED_AT = Temporal.Instant.from('2026-12-10T00:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const PLACES: Record<string, { readonly here: string; readonly there: string }> = {
  AU: { here: '4113', there: '2000' },
  ZZ: { here: '1000001', there: '2000001' },
};

const logged: string[] = [];
beforeAll(() => {
  for (const level of ['log', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args));
    });
  }
});
afterAll(() => jest.restoreAllMocks());
beforeEach(() => {
  logged.length = 0;
});

describe.each(TEST_MARKET_IDS)('the seller map reads in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const ids = new SequenceIdGenerator(new FixedClock(NOW));
  const { here, there } = PLACES[code]!;
  const BOTH = [SELLERS_SELLER_VIEW.key, SELLERS_BUSINESS_DETAILS_VIEW.key];

  function setUp(keys: readonly string[] = BOTH) {
    const access = new Map<Id<'Seller'>, SellerAccessNow>();
    const revisions: SellerMapRevision[] = [];
    const names = new Map<Id<'Seller'>, string | null>();
    const carriers = new Set<Id<'Seller'>>();
    const events: string[] = [];
    const audit = new RecordingAudit();
    const state = { identity: 'ok' as 'ok' | 'refuses' | 'down', auditFails: false };
    const reader: SellerMapReader = {
      revisions: (_market, postcode) =>
        Promise.resolve(
          revisions.filter(
            ({ operatingPostcode }) => postcode === undefined || operatingPostcode === postcode,
          ),
        ),
      sellersInActivity: () => Promise.resolve(carriers),
      names: (_market, sellerIds) => {
        events.push(`names:${sellerIds.length}`);
        return Promise.resolve(
          new Map(
            sellerIds.map((id) => [id, { storeName: names.get(id) ?? null, mainActivityId: null }]),
          ),
        );
      },
    };
    const unitOfWork: UnitOfWork = {
      run: (_market, work, options) => {
        events.push(options?.readOnly === true ? 'unit:read-only' : 'unit');
        return work();
      },
      runOnce: noRunOnce,
    };
    const check: AuthorisationCheck = {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    };
    const deps = {
      unitOfWork,
      sellerMap: reader,
      accessStates: {
        statesNotRejected: () => {
          events.push('identity');
          if (state.identity === 'refuses') {
            return Promise.reject(new SellerAccountAccessRefused('refused'));
          }
          if (state.identity === 'down') return Promise.reject(new Error(`no answer for ${here}`));
          return Promise.resolve(access);
        },
      },
      addressFormats: new MarketConfigSellerFormats(markets),
      onboardingAreas: {
        openCodes: () => Promise.resolve([]),
        nameOf: () => Promise.resolve(null),
        namesOf: () => Promise.resolve(new Map()),
        all: () => Promise.resolve([{ code: 'an-area', name: 'An area' }]),
        configured: () =>
          Promise.resolve([
            {
              code: 'an-area',
              region: null,
              names: { en: 'An area' },
              sellerOnboardingEnabled: true,
              deliveryEnabled: true,
            },
          ]),
      },
      areaNames: { edited: () => Promise.resolve(new Map()), forget: () => {} },
      audit: {
        record: (...args: Parameters<RecordingAudit['record']>) => {
          events.push('audit');
          return state.auditFails ? Promise.reject(new Error('audit down')) : audit.record(...args);
        },
      },
    };
    const gate = createUseCaseGate(markets, check);
    const seller = (
      now: SellerAccessNow['state'],
      given: { approved?: string | null; submitted?: string | null; name?: string } = {},
    ): Id<'Seller'> => {
      const id = ids.next<'Seller'>();
      access.set(id, { state: now, since: APPROVED_AT });
      if (given.approved !== undefined) {
        revisions.push({
          sellerId: id,
          status: 'approved',
          operatingPostcode: given.approved,
          submittedAt: APPROVED_AT,
        });
      }
      if (given.submitted !== undefined) {
        revisions.push({
          sellerId: id,
          status: 'pending',
          operatingPostcode: given.submitted,
          submittedAt: SUBMITTED_AT,
        });
      }
      names.set(id, given.name ?? null);
      return id;
    };
    return {
      seller,
      carriers,
      events,
      audit,
      state,
      all: new SellerMapSellers(gate, deps),
      open: new OpenSellerMapPostcode(gate, deps),
    };
  }

  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  const opening = (postcode = here, page = 1, activityId: string | null = null) => ({
    postcode,
    page,
    activityId,
  });

  describe('sellerMapSellers', () => {
    it('places each seller by the revision that counts for its standing', async () => {
      const t = setUp();
      const approved = t.seller('approved', { approved: here });
      const suspended = t.seller('suspended', { approved: there });
      const waiting = t.seller('pending', { submitted: here });
      const noPostcode = t.seller('approved', { approved: null });
      const noRevision = t.seller('approved');
      t.seller('pending'); // Registered, nothing submitted: not on the map.

      const answer = await t.all.execute(admin(), { activityId: null });

      const row = (
        sellerId: string,
        standing: string,
        since: Temporal.Instant,
        postcode: unknown,
      ) => ({
        sellerId,
        standing,
        since,
        postcode,
        inActivity: true,
      });
      expect(answer).toEqual(
        ok({
          sellers: [
            row(approved, 'approved', APPROVED_AT, here),
            row(suspended, 'suspended', APPROVED_AT, there),
            row(waiting, 'waiting', SUBMITTED_AT, here),
            row(noPostcode, 'approved', APPROVED_AT, null),
            row(noRevision, 'approved', APPROVED_AT, null),
          ],
          areas: [{ code: 'an-area', name: 'An area' }],
        }),
      );
      // `identity` before the unit, and the unit read-only (ADR-0025).
      expect(t.events).toEqual(['identity', 'unit:read-only']);
    });

    it('marks the sellers of an activity and still answers the others', async () => {
      const t = setUp();
      const one = t.seller('approved', { approved: here });
      t.seller('approved', { approved: here });
      t.carriers.add(one);
      const answer = await t.all.execute(admin(), { activityId: ids.next<'BusinessActivity'>() });
      if (!answer.ok) throw new Error('expected an answer');
      expect(answer.value.sellers.map(({ inActivity }) => inActivity)).toEqual([true, false]);
    });

    it('refuses without its key, when identity refuses, and an activity that is no id', async () => {
      const denied = { ok: false, error: { code: 'access.denied' } };
      const without = setUp([SELLERS_BUSINESS_DETAILS_VIEW.key]);
      await expect(without.all.execute(admin(), { activityId: null })).resolves.toEqual(denied);
      expect(without.events).toEqual([]);

      const t = setUp();
      t.state.identity = 'refuses';
      await expect(t.all.execute(admin(), { activityId: null })).resolves.toEqual(denied);
      expect(t.events).toEqual(['identity']);
      await expect(t.all.execute(admin(), { activityId: 'meat' })).resolves.toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'activityId', code: 'format' }] },
      });
    });

    it('is unavailable when identity does not answer, and logs no postcode', async () => {
      const t = setUp();
      t.state.identity = 'down';
      await expect(t.all.execute(admin(), { activityId: null })).resolves.toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      expect(logged.join()).toContain('read-failed');
      expect(logged.join()).not.toContain(here);
    });
  });

  describe('openSellerMapPostcode', () => {
    it('names the sellers of the postcode, approved first, with one audit row in the same unit', async () => {
      const t = setUp();
      const suspended = t.seller('suspended', { approved: here, name: 'Alpha' });
      const waiting = t.seller('pending', { submitted: here, name: 'Bravo' });
      const second = t.seller('approved', { approved: here, name: 'Delta' });
      const first = t.seller('approved', { approved: here, name: 'Charlie' });
      const nameless = t.seller('approved', { approved: here });
      t.seller('approved', { approved: there, name: 'Elsewhere' });
      const context = admin();

      const answer = await t.open.execute(context, opening());

      if (!answer.ok) throw new Error('expected an answer');
      expect(answer.value.rows.map(({ sellerId }) => sellerId)).toEqual([
        first,
        second,
        nameless,
        waiting,
        suspended,
      ]);
      expect(answer.value.sellers).toHaveLength(5);
      expect(t.events).toEqual(['identity', 'unit', 'names:5', 'audit']);
      expect(t.audit.entries).toHaveLength(1);
      expect(t.audit.entries[0]).toMatchObject({
        action: 'sellers.seller-map.postcode-opened',
        targetType: 'sellers.seller-map',
        targetId: 'seller-map',
        after: { postcode: here, sellerCount: 5 },
        context,
      });
      expect(JSON.stringify(t.audit.entries[0]!.after)).not.toContain('Charlie');
      expect(logged.join()).not.toContain(here);
    });

    it('audits an empty postcode too: the question itself is the record', async () => {
      const t = setUp();
      const answer = await t.open.execute(admin(), opening());
      expect(answer).toMatchObject({ ok: true, value: { rows: [], sellers: [] } });
      expect(t.audit.entries[0]).toMatchObject({ after: { postcode: here, sellerCount: 0 } });
    });

    it('gives no name when the audit row cannot be written', async () => {
      const t = setUp();
      t.seller('approved', { approved: here, name: 'Charlie' });
      t.state.auditFails = true;
      await expect(t.open.execute(admin(), opening())).resolves.toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      expect(logged.join()).not.toContain(here);
    });

    it('answers 50 names a page and audits each page with its own number', async () => {
      const t = setUp();
      for (let n = 0; n < 51; n += 1) {
        t.seller('approved', { approved: here, name: `Shop ${String(n).padStart(2, '0')}` });
      }
      const context = admin();
      const first = await t.open.execute(context, opening());
      const second = await t.open.execute(context, opening(here, 2));
      if (!first.ok || !second.ok) throw new Error('expected answers');
      expect(first.value.rows).toHaveLength(50);
      expect(second.value.rows.map(({ storeName }) => storeName)).toEqual(['Shop 50']);
      expect(second.value.sellers).toHaveLength(51);
      expect(t.audit.entries.map(({ after }) => after)).toEqual([
        { postcode: here, sellerCount: 50 },
        { postcode: here, sellerCount: 1 },
      ]);
    });

    it('names only the sellers of the activity asked for', async () => {
      const t = setUp();
      const one = t.seller('approved', { approved: here, name: 'Charlie' });
      t.seller('approved', { approved: here, name: 'Delta' });
      t.carriers.add(one);
      const answer = await t.open.execute(
        admin(),
        opening(here, 1, ids.next<'BusinessActivity'>()),
      );
      if (!answer.ok) throw new Error('expected an answer');
      expect(answer.value.rows.map(({ storeName }) => storeName)).toEqual(['Charlie']);
      expect(answer.value.sellers).toHaveLength(2);
      expect(t.events).toContain('names:1');
    });

    it.each([
      ['sellers.seller.view', SELLERS_SELLER_VIEW.key],
      ['sellers.business-details.view', SELLERS_BUSINESS_DETAILS_VIEW.key],
    ])('refuses without %s, with no read and no audit row', async (_name, missing) => {
      const t = setUp(BOTH.filter((key) => key !== missing));
      await expect(t.open.execute(admin(), opening())).resolves.toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(t.events).toEqual([]);
    });

    it('refuses when identity refuses, before any name is read', async () => {
      const t = setUp();
      t.state.identity = 'refuses';
      await expect(t.open.execute(admin(), opening())).resolves.toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(t.events).toEqual(['identity']);
    });

    it('refuses a postcode the Market cannot have, a bad page and a bad activity, unread', async () => {
      const t = setUp();
      const refused = async (input: ReturnType<typeof opening>, path: string) => {
        await expect(t.open.execute(admin(), input)).resolves.toMatchObject({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path }] },
        });
      };
      await refused(opening('12'), 'postcode');
      await refused(opening('Name of a shop'), 'postcode');
      for (const page of [0, 1.5, 1001]) await refused(opening(here, page), 'page');
      await refused(opening(here, 1, 'meat'), 'activityId');
      expect(t.events).toEqual([]);
      expect(logged.join()).not.toContain('Name of a shop');
    });
  });

  it('calls nobody "not selling" while the orders are not known', () => {
    expect(mapStatusOf('approved', null)).toBe('approved');
    expect(mapStatusOf('approved', 0)).toBe('not-selling');
    expect(mapStatusOf('approved', 2)).toBe('selling');
    expect(mapStatusOf('suspended', 2)).toBe('suspended');
    expect(mapStatusOf('waiting', null)).toBe('waiting');
  });
});
