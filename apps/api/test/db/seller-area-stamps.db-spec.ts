import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { reservedWordsOf } from '../../src/modules/sellers/domain/reserved-words';
import type { Sealed } from '../../src/modules/sellers/domain/sealed';
import { parseShopSlug } from '../../src/modules/sellers/domain/shop-slug';
import { PrismaSellerAreaStamps } from '../../src/modules/sellers/infrastructure/prisma-seller-area-stamps';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Sellers follow their postcode (ADR-0060 decision 7, phase 4) on PostgreSQL, for both Market
// fixtures, as the application role: the clear `seller_files.operating_postcode` and its CHECK,
// the fill job's page and guarded write, Market isolation, and that only an address save writes
// the area code (a save of another group never writes back a code it read). Sellers are inserted
// as the application role and removed as the owner at the end.

/** After the rows' `created_at` (now()), as a save's change time must be. */
const later = () => Temporal.Now.instant().add({ minutes: 1 });
const NO_WORDS = reservedWordsOf({ slugs: [], claimWords: [] });
/** A value the ciphertext CHECK accepts (version prefix, base64url, at least 41 characters). */
const sealedText = (tag: string): string => `v1.${tag.replaceAll('-', '')}`.padEnd(48, 'A');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('seller area stamps in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const created: string[] = [];
  let db: Persistence;
  let areaStamps: PrismaSellerAreaStamps;
  let files: PrismaSellerFileRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    areaStamps = new PrismaSellerAreaStamps(db.service);
    files = new PrismaSellerFileRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([sql.connect(), owner.connect()]);
  });
  afterAll(async () => {
    for (const sellerId of created) {
      await owner.query('DELETE FROM sellers.seller_files WHERE seller_id = $1', [sellerId]);
    }
    await Promise.all([sql.end(), owner.end(), db.close()]);
  });

  const inUnitOf =
    (target: typeof market) =>
    <T>(work: () => Promise<T>): Promise<T> =>
      db.unitOfWork
        .run(target, async () => ({ ok: true as const, value: await work() }))
        .then((result) => {
          if (!result.ok) throw new Error('unit failed');
          return result.value;
        });
  const inUnit = inUnitOf(market);

  async function insertSeller(
    fields: { address?: string | null; postcode?: string | null; area?: string | null },
    target = market,
  ): Promise<Id<'Seller'>> {
    const sellerId = uuid7();
    created.push(sellerId);
    await sql.query(
      `INSERT INTO sellers.seller_files
         (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
          draft_complete, last_changed_at, version, created_at,
          address_ciphertext, operating_postcode, service_area_code)
       VALUES ($1, $2, $3, 'self', true, false, now(), 1, now(), $4, $5, $6)`,
      [
        sellerId,
        target.marketId,
        target.tenantId,
        fields.address ?? null,
        fields.postcode ?? null,
        fields.area ?? null,
      ],
    );
    return sellerId as Id<'Seller'>;
  }

  async function row(sellerId: string) {
    const { rows } = await sql.query<{
      operating_postcode: string | null;
      service_area_code: string | null;
      version: number;
    }>(
      'SELECT operating_postcode, service_area_code, version FROM sellers.seller_files WHERE seller_id = $1',
      [sellerId],
    );
    return rows[0];
  }

  it('refuses a postcode that is not a plain postcode', async () => {
    const sellerId = await insertSeller({});
    for (const bad of ['', '4000;--', 'x'.repeat(17), "4000'"]) {
      await expect(
        sql.query('UPDATE sellers.seller_files SET operating_postcode = $1 WHERE seller_id = $2', [
          bad,
          sellerId,
        ]),
      ).rejects.toMatchObject({ code: '23514' });
    }
    await sql.query(
      'UPDATE sellers.seller_files SET operating_postcode = $1 WHERE seller_id = $2',
      ['4000', sellerId],
    );
    expect((await row(sellerId))?.operating_postcode).toBe('4000');
  });

  it('pages the files with an address and no postcode in id order, in its Market only', async () => {
    const tag = randomUUID().replaceAll('-', '');
    const a = await insertSeller({ address: sealedText(`${tag}a`) });
    const b = await insertSeller({ address: sealedText(`${tag}b`) });
    await insertSeller({ address: sealedText(`${tag}filled`), postcode: '4000' });
    await insertSeller({ address: null });
    await insertSeller({ address: sealedText(`${tag}other`) }, other);

    const mine = async (after: Id<'Seller'> | null, limit: number) =>
      (await inUnit(() => areaStamps.unfilled(market, after, limit))).filter((entry) =>
        entry.address.startsWith(`v1.${tag}`),
      );
    const first = await inUnit(() => areaStamps.unfilled(market, null, 10_000));
    const ids = first.map((entry) => entry.sellerId);
    expect([...ids].sort()).toEqual(ids);
    expect((await mine(null, 10_000)).map((entry) => entry.sellerId)).toEqual([a, b]);
    expect((await mine(a, 10_000)).map((entry) => entry.sellerId)).toEqual([b]);
    const page = await inUnit(() => areaStamps.unfilled(market, null, 1));
    expect(page).toHaveLength(1);
  });

  it('fills only a file that still holds the same address and no postcode, never across Markets', async () => {
    const address = sealedText(randomUUID()) as Sealed<'address'>;
    const sellerId = await insertSeller({ address, area: 'old-area' });

    expect(
      await inUnitOf(other)(() =>
        areaStamps.fill(other, sellerId, {
          address,
          operatingPostcode: '4000',
          serviceAreaCode: 'x',
        }),
      ),
    ).toEqual({ written: false, codeBefore: null });
    expect(
      await inUnit(() =>
        areaStamps.fill(market, sellerId, {
          address: sealedText('another') as Sealed<'address'>,
          operatingPostcode: '4000',
          serviceAreaCode: 'x',
        }),
      ),
    ).toEqual({ written: false, codeBefore: null });
    expect(
      await inUnit(() =>
        areaStamps.fill(market, sellerId, {
          address,
          operatingPostcode: '4000',
          serviceAreaCode: null,
        }),
      ),
    ).toEqual({ written: true, codeBefore: 'old-area' });
    expect(await row(sellerId)).toEqual({
      operating_postcode: '4000',
      service_area_code: null,
      version: 1,
    });
    // Filled once: a second run writes nothing.
    expect(
      await inUnit(() =>
        areaStamps.fill(market, sellerId, {
          address,
          operatingPostcode: '4001',
          serviceAreaCode: 'y',
        }),
      ),
    ).toEqual({ written: false, codeBefore: null });
  });

  it('writes the area code and postcode only with an address save, never back from another save', async () => {
    const sellerId = await insertSeller({ postcode: '4000', area: 'before' });
    const slug = parseShopSlug(`area-${randomUUID().slice(0, 8)}`, NO_WORDS);
    if (!slug.ok) throw new Error('the test slug is well formed');

    const saved = await inUnit(async () => {
      const file = await files.findById(market, sellerId);
      // An area change moves the seller after this unit read the file (no version change).
      await owner.query(
        "UPDATE sellers.seller_files SET service_area_code = 'after' WHERE seller_id = $1",
        [sellerId],
      );
      const applied = file!.saveSlug(slug.value, later(), {
        identifierRequired: false,
        identifierScheme: 'abn',
      });
      if (!applied.ok) throw new Error('the slug is accepted by the aggregate');
      return await files.saveDraft(market, file!);
    });

    expect(saved).toBe(true);
    expect(await row(sellerId)).toEqual({
      operating_postcode: '4000',
      service_area_code: 'after',
      version: 2,
    });

    const addressed = await inUnit(async () => {
      const file = await files.findById(market, sellerId);
      const applied = file!.saveAddress(
        {
          address: sealedText('newaddress') as Sealed<'address'>,
          registeredAddress: null,
          serviceAreaCode: 'new-area',
          operatingPostcode: '4999',
          zones: null,
          zone: { chosen: undefined, hint: undefined },
        },
        later(),
        { identifierRequired: false, identifierScheme: 'abn' },
      );
      if (!applied.ok) throw new Error('the address is accepted by the aggregate');
      return await files.saveDraft(market, file!);
    });
    expect(addressed).toBe(true);
    expect(await row(sellerId)).toEqual({
      operating_postcode: '4999',
      service_area_code: 'new-area',
      version: 3,
    });
  });

  it('lists the stamps of its Market in id order and moves a code only from the value it still has', async () => {
    const tag = randomUUID().slice(0, 8);
    const area = `area-${tag}`;
    const a = await insertSeller({ postcode: '4001', area });
    const b = await insertSeller({ postcode: null, area });
    const none = await insertSeller({});
    const foreign = await insertSeller({ postcode: '4001', area }, other);

    const stamps = await inUnit(() => areaStamps.stampsOf(market));
    const ids = stamps.map((entry) => entry.sellerId);
    expect([...ids].sort()).toEqual(ids);
    expect(ids).toEqual(expect.arrayContaining([a, b]));
    expect(ids).not.toContain(none);
    expect(ids).not.toContain(foreign);
    expect(stamps.find((entry) => entry.sellerId === a)).toEqual({
      sellerId: a,
      operatingPostcode: '4001',
      serviceAreaCode: area,
      storeName: null,
    });

    const moved = await inUnit(() =>
      areaStamps.restamp(market, [
        { sellerId: b, from: area, to: null },
        { sellerId: a, from: 'some-other-area', to: null },
        { sellerId: foreign, from: area, to: null },
      ]),
    );
    expect(moved).toBe(1);
    expect(await row(a)).toMatchObject({ service_area_code: area, version: 1 });
    expect(await row(b)).toMatchObject({ service_area_code: null, version: 1 });
    expect(await row(foreign)).toMatchObject({ service_area_code: area });
    expect(
      await inUnit(() => areaStamps.restamp(market, [{ sellerId: none, from: null, to: area }])),
    ).toBe(1);
    expect(await row(none)).toMatchObject({ service_area_code: area });
  });
});
