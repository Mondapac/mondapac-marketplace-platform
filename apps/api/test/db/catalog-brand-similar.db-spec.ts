import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testAuthenticatedActor, testCallContext } from '@mondapac/shared-kernel/testing';
import { BrandList } from '../../src/modules/catalog/application/use-cases/brand-list.use-case';
import { BrandSimilar } from '../../src/modules/catalog/application/use-cases/brand-similar.use-case';
import { Brand } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandReader } from '../../src/modules/catalog/infrastructure/prisma-brand.reader';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { brandLocales } from '../support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';

// The brands similar to a proposal (brands upgrade PR 4.1) on PostgreSQL as the application role, for
// both Market fixtures: only active brands are compared, by name and by alias, and the list and the
// card agree. Brands are shared by every Market and other files write them too, so each case uses a
// first word nobody else uses.

const T0 = Temporal.Instant.from('2026-12-24T01:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
let sequence = 0;
const uuid7 = <K extends string>(): Id<K> =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10))) as Id<K>;
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 12)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('similar brands in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const context = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: uuid7<'Account'>(),
      sessionId: uuid7<'Session'>(),
      sellerId: null,
    }),
  );
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let list: BrandList;
  let similar: BrandSimilar;

  beforeAll(() => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, { next: uuid7 });
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    const brandReader = new PrismaBrandReader(persistence.service);
    similar = new BrandSimilar(gate, { unitOfWork: persistence.unitOfWork, brandReader });
    list = new BrandList(gate, {
      unitOfWork: persistence.unitOfWork,
      brandReader,
      policy: brandLocales(),
      brandEditProbe: { execute: () => Promise.resolve({ ok: true }) },
      sellerNames: { storeNames: () => Promise.resolve(new Map()) },
    });
  });
  afterAll(async () => {
    await persistence.close();
  });

  async function addBrand(
    name: string,
    options: { readonly draft?: boolean; readonly aliases?: readonly string[] } = {},
  ): Promise<Id<'Brand'>> {
    const created = Brand.create({
      id: uuid7<'Brand'>(),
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
        options.draft === true
          ? { kind: 'seller', sellerId: uuid7<'Seller'>() }
          : { kind: 'admin', accountId: uuid7<'Account'>() },
      summaryLocale: 'en',
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    const { id } = created.value.state;
    const unit = await persistence.unitOfWork.run(market, async () => {
      expect(await repository.add(market, created.value)).toBeNull();
      await repository.addAliases(market, id, options.aliases ?? [], T0);
      return { ok: true as const, value: null };
    });
    if (!unit.ok) throw new Error('unit failed');
    return id;
  }

  it('compares a proposal with the names and aliases of the active brands', async () => {
    const word = tag();
    const proposal = await addBrand(`${word} Food`, { draft: true });
    const foods = await addBrand(`${word} Foods`);
    const alias = `The ${word} Food`;
    const byAlias = await addBrand(`Zz ${tag()}`, { aliases: [alias] });
    const mart = await addBrand(`${word} Mart`);
    const otherProposal = await addBrand(`${word} Fooda`, { draft: true });

    const card = await similar.execute(context, { brandId: proposal });
    if (!card.ok) throw new Error(card.error.code);
    expect(
      card.value.items.map((row) => [row.id, row.similarity, row.lettersApart, row.matchedAlias]),
    ).toEqual([
      [foods, 'close-spelling', 1, null],
      [byAlias, 'one-word', null, alias],
      [mart, 'same-start', null, null],
    ]);
    expect(card.value.total).toBe(3);
    expect(card.value.items[0]).toMatchObject({ slug: `${word}-foods`, productCount: 0 });

    const page = await list.execute(context, { ids: `${proposal},${foods},${otherProposal}` });
    if (!page.ok) throw new Error(page.error.code);
    const column = new Map(page.value.items.map((row) => [row.id, row.similar]));
    expect(column.get(proposal)).toEqual({ id: foods, name: `${word} Foods`, others: 2 });
    expect(column.get(otherProposal)).toMatchObject({ id: foods });
    expect(column.get(foods)).toBeNull();
  });
});
