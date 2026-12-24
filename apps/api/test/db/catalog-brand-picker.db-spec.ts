import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { Brand } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandReader } from '../../src/modules/catalog/infrastructure/prisma-brand.reader';
import { PrismaBrandPicker } from '../../src/modules/catalog/infrastructure/prisma-brand-picker';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The Brand field's reads (brands v2 phase 4) on PostgreSQL, for both Market fixtures: active
// brands found by name, slug or alias with their aliases, a LIKE wildcard taken literally, and the
// brand a text resolves to by the publish rule. Other files write brands too, so each case uses
// words nobody else uses.

const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('brand picker in market %s (database integration)', (code) => {
  const market = marketOf(code);
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let picker: PrismaBrandPicker;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, {
      next: <K extends string>() => uuid7() as Id<K>,
    });
    picker = new PrismaBrandPicker(persistence.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await owner.end();
    await persistence.close();
  });

  const inUnit = <T>(work: () => Promise<T>): Promise<T> =>
    persistence.unitOfWork
      .run(market, async () => ({ ok: true as const, value: await work() }), { readOnly: false })
      .then((result) => {
        if (!result.ok) throw new Error('unit failed');
        return result.value;
      });

  async function addBrand(name: string, status: 'active' | 'draft' = 'active'): Promise<Brand> {
    const created = Brand.create({
      id: uuid7() as Id<'Brand'>,
      content: {
        name,
        summary: null,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      origin:
        status === 'active'
          ? { kind: 'admin', accountId: uuid7() as Id<'Account'> }
          : { kind: 'seller', sellerId: uuid7() as Id<'Seller'> },
      summaryLocale: 'en',
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    expect(await inUnit(() => repository.add(market, created.value))).toBeNull();
    return created.value;
  }

  const addAlias = (brandId: string, alias: string) =>
    owner.query(
      'INSERT INTO catalog.brand_aliases (id, brand_id, alias, created_at) VALUES ($1, $2, $3, $4)',
      [uuid7(), brandId, alias, T0.toString()],
    );

  it('finds active brands by name, slug or alias with their aliases; never a draft', async () => {
    const word = tag();
    const named = await addBrand(`Zz ${word} Foods`);
    const aliased = await addBrand(`Other ${tag()}`);
    await addAlias(aliased.state.id, `${word.toUpperCase()} Old`);
    await addBrand(`${word} Draft`, 'draft');

    const found = await inUnit(() => picker.findActive(market, word, 50));
    expect(found.map((row) => row.brand.id).sort()).toEqual(
      [named.state.id, aliased.state.id].sort(),
    );
    expect(found.find((row) => row.brand.id === aliased.state.id)?.aliases).toEqual([
      `${word.toUpperCase()} Old`,
    ]);
    expect(await inUnit(() => picker.findActive(market, `${word}%`, 50))).toEqual([]);
    expect(await inUnit(() => picker.findActive(market, `${word}_`, 50))).toEqual([]);
  });

  it('keeps the names that start with the text when more brands contain it than the cap', async () => {
    const word = tag();
    for (let n = 0; n < 3; n += 1) await addBrand(`Aa ${n} ${word}`);
    const leading = await addBrand(`${word} Zz Leading`);
    const found = await inUnit(() => picker.findActive(market, word, 2));
    expect(found[0]?.brand.id).toBe(leading.state.id);
    expect(found).toHaveLength(3);
  });

  it('resolves a text by the publish rule: name, any case, alias; never a draft', async () => {
    const word = tag();
    const brand = await addBrand(`Yy ${word}`);
    await addAlias(brand.state.id, `${word} Alias`);
    await addBrand(`Draft ${word}`, 'draft');

    expect((await inUnit(() => picker.resolve(market, `Yy ${word}`)))?.id).toBe(brand.state.id);
    expect((await inUnit(() => picker.resolve(market, ` yy  ${word.toUpperCase()} `)))?.id).toBe(
      brand.state.id,
    );
    expect((await inUnit(() => picker.resolve(market, `${word} alias`)))?.id).toBe(brand.state.id);
    expect(await inUnit(() => picker.resolve(market, `Draft ${word}`))).toBeNull();
    expect(await inUnit(() => picker.resolve(market, `${word} nothing`))).toBeNull();
  });

  it("reads one seller's proposals, newest first, any status, and no other seller's", async () => {
    const reader = new PrismaBrandReader(persistence.service);
    const first = await addBrand(`Pp first ${tag()}`, 'draft');
    const seller = first.state.proposedBySellerId!;
    await addBrand(`Pp other ${tag()}`, 'draft');
    const created = Brand.create({
      id: uuid7() as Id<'Brand'>,
      content: {
        name: `Pp second ${tag()}`,
        summary: null,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      slug: `pp-second-${tag()}`,
      origin: { kind: 'seller', sellerId: seller },
      summaryLocale: 'en',
      now: T0.add({ hours: 1 }),
    });
    if (!created.ok) throw new Error(created.error.code);
    expect(await inUnit(() => repository.add(market, created.value))).toBeNull();
    const rows = await inUnit(() => reader.proposalsBy(market, seller, 20));
    expect(rows.map((row) => row.id)).toEqual([created.value.state.id, first.state.id]);
  });
});
