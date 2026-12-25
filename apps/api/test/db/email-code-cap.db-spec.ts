import { randomBytes, randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import { testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  GLOBAL_EMAIL_CODE_KEY,
  popupShareKey,
  reserveCodeMail,
  type CodeMailCapDependencies,
  type CodeMailCapVerdict,
} from '../../src/modules/identity/application/email-code/code-mail-cap';
import type { EmailCodePolicy } from '../../src/modules/identity/domain/email-sign-in-code';
import { IDENTITY_EVENTS } from '../../src/modules/identity/domain/events';
import { HmacThrottleKeys } from '../../src/modules/identity/infrastructure/sessions/hmac-throttle-keys';
import { PrismaThrottleRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-throttle.repository';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import { TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import { createPersistence, marketOf, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The hourly cap of mailed codes and the sign-up popup's share of it on PostgreSQL, as the
// application role (guest sign-up 0.1): racing requests, the alerts with their count, a unit that
// fails, and a count given back after the window has moved on.

describe('the hourly cap of mailed codes (database integration)', () => {
  const START = Temporal.Instant.from('2026-12-25T01:00:00Z');
  let sql: Client;
  let db: Persistence;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    // Ten codes an hour, four of them for the popup.
    const policy = { hourlyCap: 10, popupSharePercent: 40 } as EmailCodePolicy;
    let deps: CodeMailCapDependencies;

    beforeEach(() => {
      const catalogue = new EventCatalogue();
      catalogue.register('identity', IDENTITY_EVENTS);
      catalogue.seal();
      deps = {
        throttles: new PrismaThrottleRepository(db.service),
        // A secret of its own gives every test its own counters.
        keys: new HmacThrottleKeys(randomBytes(32)),
        outbox: new PrismaOutboxWriterFactory(
          modelMap,
          db.service,
          catalogue,
          ids,
          NO_PERMISSION_KEYS,
        ).forModule('identity'),
        ids: ids,
      };
    });

    const correlationId = () => `db-code-cap-${randomUUID()}`;
    const ask = async (source: 'popup' | 'checkout', id: string, now = START) => {
      const context = testCallContext(market, 'anonymous', id);
      const run = await db.unitOfWork.run<CodeMailCapVerdict, never>(market, async () =>
        ok(await reserveCodeMail(deps, context, policy, source, now)),
      );
      if (!run.ok) throw new Error('unit failed');
      return run.value;
    };
    const attempts = async (key: string) => {
      const run = await db.unitOfWork.run<number, never>(market, async () => {
        const row = await db.service.tx(market).identitySignInThrottle.findFirst({
          where: {
            marketId: market.marketId,
            kind: 'email-code.global',
            keyHash: Uint8Array.from(deps.keys.origin(market, key)),
          },
          select: { attempts: true },
        });
        return ok(row?.attempts ?? 0);
      });
      return run.ok ? run.value : -1;
    };
    const alerts = async (id: string) => {
      const { rows } = await sql.query<{ payload: unknown }>(
        `SELECT payload FROM identity.outbox
         WHERE market_id = $1 AND correlation_id = $2
           AND type = 'identity.email-code-cap-alerted.v1'`,
        [market.marketId, id],
      );
      return rows.map((row) => row.payload);
    };

    it('lets a racing popup take exactly its share, alerts once, and leaves the rest to checkout', async () => {
      const id = correlationId();
      const popup = await Promise.all(Array.from({ length: 9 }, () => ask('popup', id)));

      expect(popup.filter((verdict) => verdict.allowed)).toHaveLength(4);
      expect(await attempts(GLOBAL_EMAIL_CODE_KEY)).toBe(4);
      expect(await alerts(id)).toEqual([{ share: 'popup', level: 'reached' }]);

      const rest = correlationId();
      const checkout = await Promise.all(Array.from({ length: 8 }, () => ask('checkout', rest)));

      expect(checkout.filter((verdict) => verdict.allowed)).toHaveLength(6);
      const told = await alerts(rest);
      expect(told).toHaveLength(3);
      expect(told).toEqual(
        expect.arrayContaining([
          { share: 'market', level: 'half' },
          { share: 'market', level: 'most' },
          { share: 'market', level: 'reached' },
        ]),
      );
    });

    it('keeps neither a count nor an alert of a unit that fails', async () => {
      const id = correlationId();
      for (let i = 0; i < 4; i += 1) await ask('checkout', id);
      const context = testCallContext(market, 'anonymous', id);

      await expect(
        db.unitOfWork.run(market, async () => {
          await reserveCodeMail(deps, context, policy, 'checkout', START);
          throw new Error('after the count');
        }),
      ).rejects.toThrow('after the count');

      expect(await attempts(GLOBAL_EMAIL_CODE_KEY)).toBe(4);
      expect(await alerts(id)).toEqual([]);
      await ask('checkout', id);
      expect(await alerts(id)).toEqual([{ share: 'market', level: 'half' }]);
    });

    it('gives the popup a new share with the new hour, and a late give-back does not touch it', async () => {
      const id = correlationId();
      const rule = { limit: 10, windowMinutes: 60, blockMinutes: 0 };
      const keyHash = deps.keys.origin(market, GLOBAL_EMAIL_CODE_KEY);
      const early = await db.unitOfWork.run(market, async () =>
        ok(
          await deps.throttles.reserve(
            market,
            [{ kind: 'email-code.global', keyHash, accountKey: null, rule }],
            START,
          ),
        ),
      );
      if (!early.ok) throw new Error('unit failed');
      for (let i = 0; i < 5; i += 1) await ask('popup', id);
      expect(await attempts(popupShareKey(START))).toBe(5);

      const later = START.add({ minutes: 60 });
      expect(await ask('popup', id, later)).toEqual({ allowed: true });
      await db.unitOfWork.run(market, async () =>
        ok(await deps.throttles.release(market, early.value)),
      );

      expect(await attempts(GLOBAL_EMAIL_CODE_KEY)).toBe(1);
      expect(await attempts(popupShareKey(later))).toBe(1);
    });
  });
});
