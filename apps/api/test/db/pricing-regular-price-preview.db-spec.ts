import { randomBytes } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  FakeOfferSellUnits,
  InMemoryFirstPriceReference,
  InMemoryPriceSeries,
} from '../support/pricing-fakes';
import { draftingAnswers } from '../support/seller-drafting-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { PreviewRegularPrices } from '../../src/modules/pricing/application/use-cases/preview-regular-prices.use-case';
import { SetRegularPrice } from '../../src/modules/pricing/application/use-cases/set-regular-price.use-case';
import { PRICING_AUDIT_ACTIONS } from '../../src/modules/pricing/domain/audit';
import { PRICING_EVENTS } from '../../src/modules/pricing/domain/events';
import { ConfigPricingPolicyProvider } from '../../src/modules/pricing/infrastructure/config-pricing-policy-provider';
import { PrismaPriceSeriesRepository } from '../../src/modules/pricing/infrastructure/prisma-price-series.repository';
import { PrismaWriteRateCounterRepository } from '../../src/modules/pricing/infrastructure/prisma-write-rate-counter.repository';
import { PrismaWriteRefusalThrottleRepository } from '../../src/modules/pricing/infrastructure/prisma-write-refusal-throttle.repository';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// `pricing.preview-regular-prices` on PostgreSQL (seller assistant phase 1, PR 4a), for both
// Market fixtures, with the real repositories: a preview writes no series, record, audit row or
// outbox event (its series read runs in a read-only unit, which refuses a write), and its only
// rows are the preview counters, counted per line in their own kinds (first prices once more).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const policies = new ConfigPricingPolicyProvider(markets);

/** The series of one Offer ($2), for counts scoped to this test's rows. */
const SERIES_OF = 'SELECT id FROM pricing.price_series WHERE market_id = $1 AND offer_id = $2';

const BASE = { AU: { currency: 'AUD', base: 10_000n }, ZZ: { currency: 'JPY', base: 1_000n } };

describe.each(TEST_MARKETS)(
  'pricing.preview-regular-prices in market %s (database integration)',
  (code) => {
    const market: MarketContext = marketOf(code);
    const { currency, base } = BASE[code];
    const clock = new FixedClock(Temporal.Instant.from('2026-12-08T10:00:00Z'));
    const ids = new UuidV7IdGenerator(clock);
    let persistence: Persistence;
    let sql: Client;
    let audit: AuditWriter;

    beforeAll(async () => {
      persistence = createPersistence();
      sql = new Client({ connectionString: testDatabaseUrl() });
      await sql.connect();
      const auditCatalogue = new AuditActionCatalogue();
      auditCatalogue.register('pricing', PRICING_AUDIT_ACTIONS);
      auditCatalogue.seal();
      audit = PersistenceModule.auditWriterFor('pricing').useFactory(
        auditCatalogue,
        ids,
        clock,
        NO_PERMISSION_KEYS,
      ) as AuditWriter;
    });
    afterAll(async () => {
      await sql.end();
      await persistence.close();
    });

    function useCases(offers: FakeOfferSellUnits) {
      const events = new EventCatalogue();
      events.register('pricing', PRICING_EVENTS);
      events.seal();
      const common = {
        unitOfWork: persistence.unitOfWork,
        series: new PrismaPriceSeriesRepository(persistence.service),
        counters: new PrismaWriteRateCounterRepository(persistence.service),
        offers,
        policies,
        clock,
        ids,
      };
      return {
        // R4's reads in memory (no other business sells the Variant): what matters here is
        // that a first price is measured, so its line is counted in the reference kinds.
        preview: new PreviewRegularPrices(gate, {
          ...common,
          reference: new InMemoryFirstPriceReference(new InMemoryPriceSeries()).ports,
        }),
        save: new SetRegularPrice(gate, {
          drafting: draftingAnswers(),
          ...common,
          throttles: new PrismaWriteRefusalThrottleRepository(persistence.service),
          audit,
          outbox: new PrismaOutboxWriterFactory(
            modelMap,
            persistence.service,
            events,
            ids,
            NO_PERMISSION_KEYS,
          ).forModule('pricing'),
        }),
      };
    }

    const count = async (query: string, params: unknown[]) =>
      Number((await sql.query<{ n: string }>(query, params)).rows[0]!.n);

    it('writes no series, record, audit row or event; counts each line in the preview kinds', async () => {
      const offers = new FakeOfferSellUnits();
      const sellerId = ids.next<'Seller'>();
      const accountId = ids.next<'Account'>();
      const offerId = ids.next<'Offer'>();
      const priced = ids.next<'Variant'>();
      const fresh = ids.next<'Variant'>();
      offers.put(market, offerId, {
        sellerId,
        productId: ids.next<'Product'>(),
        deleted: false,
        priceableVariantIds: [priced, fresh],
      });
      const correlationId = `pricing-preview-${randomBytes(6).toString('hex')}`;
      const context: CallContext = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId,
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
        correlationId,
      );
      const { preview, save } = useCases(offers);
      const saved = await save.execute(context, {
        offerId,
        variantId: priced,
        price: { amount: base.toString(), currency },
        expectedVersion: null,
      });
      expect(saved.ok).toBe(true);
      const seriesBefore = await count(
        'SELECT count(*) AS n FROM pricing.price_series WHERE market_id = $1 AND offer_id = $2',
        [code, offerId],
      );
      const recordsBefore = await count(
        `SELECT count(*) AS n FROM pricing.regular_price_records
        WHERE market_id = $1 AND series_id IN (${SERIES_OF})`,
        [code, offerId],
      );
      const outboxBefore = await count(
        `SELECT count(*) AS n FROM pricing.outbox WHERE market_id = $1 AND aggregate_id IN (${SERIES_OF})`,
        [code, offerId],
      );
      const auditBefore = await count(
        'SELECT count(*) AS n FROM platform.audit_log WHERE market_id = $1 AND correlation_id = $2',
        [code, correlationId],
      );

      const answer = await preview.execute(context, {
        lines: [
          { offerId, variantId: priced, amount: (base * 3n).toString() },
          { offerId, variantId: fresh, amount: base.toString() },
        ],
      });

      expect(answer).toEqual({
        ok: true,
        value: {
          lines: [
            {
              offerId,
              variantId: priced,
              outcome: 'held',
              code: null,
              seriesVersion: saved.ok ? saved.value.seriesVersion : -1,
            },
            { offerId, variantId: fresh, outcome: 'accepted', code: null, seriesVersion: null },
          ],
        },
      });
      expect(
        await count(
          'SELECT count(*) AS n FROM pricing.price_series WHERE market_id = $1 AND offer_id = $2',
          [code, offerId],
        ),
      ).toBe(seriesBefore);
      expect(
        await count(
          `SELECT count(*) AS n FROM pricing.regular_price_records
          WHERE market_id = $1 AND series_id IN (${SERIES_OF})`,
          [code, offerId],
        ),
      ).toBe(recordsBefore);
      expect(
        await count(
          `SELECT count(*) AS n FROM pricing.outbox WHERE market_id = $1 AND aggregate_id IN (${SERIES_OF})`,
          [code, offerId],
        ),
      ).toBe(outboxBefore);
      expect(
        await count(
          'SELECT count(*) AS n FROM platform.audit_log WHERE market_id = $1 AND correlation_id = $2',
          [code, correlationId],
        ),
      ).toBe(auditBefore);
      const { rows: counters } = await sql.query<{ kind: string; actor: string; count: number }>(
        `SELECT kind, actor_account_id AS actor, count FROM pricing.write_rate_counters
        WHERE market_id = $1 AND actor_account_id IN ($2, $3) ORDER BY kind COLLATE "C"`,
        [code, accountId, sellerId],
      );
      expect(counters.map((c) => [c.kind, c.actor, c.count])).toEqual([
        // Only the first price (the line measured against the reference) counts here.
        ['preview-reference.account.day', accountId, 1],
        ['preview-reference.account.minute', accountId, 1],
        ['preview-reference.seller.day', sellerId, 1],
        ['preview.account.day', accountId, 2],
        ['preview.account.minute', accountId, 2],
        ['preview.seller.day', sellerId, 2],
        ['write.account.day', accountId, 1],
        ['write.account.minute', accountId, 1],
      ]);
    });
  },
);
