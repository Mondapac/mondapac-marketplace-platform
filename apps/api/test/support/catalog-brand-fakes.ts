import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  BrandDetailRecord,
  BrandListPage,
  BrandListQuery,
  BrandPageFilter,
  BrandPageQuery,
  BrandReader,
  BrandRowStats,
  MergeQueueRecord,
  PublicBrandRecord,
} from '../../src/modules/catalog/application/ports/brand.reader';
import type {
  BrandImageFacts,
  BrandImageStore,
  NewBrandImage,
  StoredBrandRendition,
} from '../../src/modules/catalog/application/ports/brand-image.store';
import type { BrandRepository } from '../../src/modules/catalog/application/ports/brand.repository';
import type {
  BrandPickCandidate,
  BrandPicker,
} from '../../src/modules/catalog/application/ports/brand-picker';
import type { UnlinkedBrandNamesStore } from '../../src/modules/catalog/application/ports/unlinked-brand-names.store';
import type {
  IgnoredNameRecord,
  UnlinkedTextRow,
} from '../../src/modules/catalog/application/brands/unlinked-names';
import type {
  BrandImageFormat,
  BrandImageSize,
} from '../../src/modules/catalog/domain/brand-image';
import {
  Brand,
  brandNameKey,
  sameBrandSpelling,
  type BrandState,
} from '../../src/modules/catalog/domain/brand';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';

/**
 * In-memory brand store for the HTTP tests of the brand routes: one table of brands shared by
 * every Market (as in the database), the aliases, the merge queue and the per-Market product
 * facts the reader needs. It keeps the rules the database enforces: a unique slug, a unique alias
 * whatever its case, the version check on save.
 */
export class MemoryBrands implements BrandRepository, BrandReader, BrandPicker {
  readonly brands = new Map<string, BrandState>();
  readonly aliases = new Map<string, string>(); // lower(alias) -> brand id (original spelling kept below)
  readonly spellings = new Map<string, string>(); // lower(alias) -> alias
  readonly candidates: { groupKey: string; brandId: string; status: 'open' | 'resolved' }[] = [];
  /** `${marketId}:${brandId}` -> number of products. */
  readonly productCounts = new Map<string, number>();
  /** `${marketId}:${sellerId}` of sellers with an ownBrand product. */
  readonly ownBrandSellers = new Set<string>();
  /** `${marketId}:${brandId}` -> number of distinct sellers with a published product. */
  readonly sellerCounts = new Map<string, number>();
  readonly liveCounts = new Map<string, number>();
  /** `${marketId}:${brandId}` -> ids of the live products. */
  readonly liveProducts = new Map<string, Id<'Product'>[]>();
  /** `${marketId}:${lower(spelling)}` -> published products with no brand and that brand text. */
  readonly unbranded = new Map<string, number>();

  seed(state: BrandState): void {
    this.brands.set(state.id, state);
  }

  seedAlias(brandId: string, alias: string): void {
    this.aliases.set(alias.toLowerCase(), brandId);
    this.spellings.set(alias.toLowerCase(), alias);
  }

  reset(): void {
    this.brands.clear();
    this.aliases.clear();
    this.spellings.clear();
    this.candidates.length = 0;
    this.productCounts.clear();
    this.sellerCounts.clear();
    this.ownBrandSellers.clear();
    this.liveCounts.clear();
    this.liveProducts.clear();
    this.unbranded.clear();
  }

  // --- BrandRepository

  add(_market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null> {
    if ([...this.brands.values()].some((row) => row.slug === brand.state.slug)) {
      return Promise.resolve('brand.slug-taken');
    }
    this.brands.set(brand.state.id, brand.state);
    return Promise.resolve(null);
  }

  findById(_market: MarketContext, id: Id<'Brand'>): Promise<Brand | null> {
    const state = this.brands.get(id);
    return Promise.resolve(state === undefined ? null : Brand.restore(state));
  }

  findBySlug(_market: MarketContext, slug: string): Promise<Brand | null> {
    const state = [...this.brands.values()].find((row) => row.slug === slug);
    return Promise.resolve(state === undefined ? null : Brand.restore(state));
  }

  save(_market: MarketContext, brand: Brand): Promise<'brand.slug-taken' | null> {
    const stored = this.brands.get(brand.state.id);
    if (stored === undefined || stored.version !== brand.persistedVersion) {
      return Promise.reject(new StaleAggregateError('brand', brand.state.id));
    }
    if (
      [...this.brands.values()].some(
        (row) => row.id !== brand.state.id && row.slug === brand.state.slug,
      )
    ) {
      return Promise.resolve('brand.slug-taken');
    }
    this.brands.set(brand.state.id, brand.state);
    return Promise.resolve(null);
  }

  slugTaken(_market: MarketContext, slug: string): Promise<boolean> {
    return Promise.resolve([...this.brands.values()].some((row) => row.slug === slug));
  }

  similarTo(
    _market: MarketContext,
    input: { readonly name: string; readonly nameKey: string; readonly limit: number },
  ): Promise<readonly BrandState[]> {
    return Promise.resolve(
      [...this.brands.values()]
        .filter(
          (row) =>
            row.status !== 'archived' &&
            (row.nameKey === input.nameKey ||
              this.aliases.get(input.name.toLowerCase()) === row.id),
        )
        .slice(0, input.limit),
    );
  }

  spellingOwners(
    _market: MarketContext,
    spelling: string,
    limit: number,
  ): Promise<readonly BrandState[]> {
    return Promise.resolve(
      [...this.brands.values()]
        .filter(
          (row) =>
            row.status !== 'archived' &&
            (sameBrandSpelling(row.name, spelling) ||
              this.aliases.get(spelling.toLowerCase()) === row.id),
        )
        .slice(0, limit),
    );
  }

  aliasesOf(_market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]> {
    return Promise.resolve(this.#aliasesOf(brandId));
  }

  openProposalCount(_market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    return Promise.resolve(
      [...this.brands.values()].filter(
        (row) => row.proposedBySellerId === sellerId && row.status === 'draft',
      ).length,
    );
  }

  addAliases(
    _market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<readonly string[]> {
    const added: string[] = [];
    for (const alias of aliases) {
      if (this.aliases.has(alias.toLowerCase())) continue;
      this.seedAlias(brandId, alias);
      added.push(alias);
    }
    return Promise.resolve(added);
  }

  spellingHolders(
    _market: MarketContext,
    spelling: string,
    except: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandState[]> {
    const holder = this.aliases.get(spelling.trim().toLowerCase());
    return Promise.resolve(
      [...this.brands.values()]
        .filter(
          (row) =>
            row.id !== except &&
            (holder === row.id ||
              (row.status !== 'archived' && sameBrandSpelling(row.name, spelling))),
        )
        .slice(0, limit),
    );
  }

  removeAliases(
    _market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number> {
    let removed = 0;
    for (const alias of aliases) {
      const key = alias.toLowerCase();
      if (this.aliases.get(key) === brandId && this.spellings.get(key) === alias) {
        this.aliases.delete(key);
        this.spellings.delete(key);
        removed += 1;
      }
    }
    return Promise.resolve(removed);
  }

  linkUnbranded(
    market: MarketContext,
    brandId: Id<'Brand'>,
    spellings: readonly string[],
    limit: number,
  ): Promise<{ readonly linked: number; readonly more: boolean }> {
    let linked = 0;
    let more = false;
    for (const spelling of spellings) {
      const key = `${market.marketId}:${spelling.trim().toLowerCase()}`;
      const waiting = this.unbranded.get(key) ?? 0;
      const take = Math.min(waiting, limit - linked);
      if (take < waiting) more = true;
      linked += take;
      if (waiting - take === 0) this.unbranded.delete(key);
      else this.unbranded.set(key, waiting - take);
      const counted = `${market.marketId}:${brandId}`;
      this.productCounts.set(counted, (this.productCounts.get(counted) ?? 0) + take);
    }
    return Promise.resolve({ linked, more });
  }

  moveAliases(_market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<void> {
    for (const [key, owner] of this.aliases) if (owner === from) this.aliases.set(key, to);
    return Promise.resolve();
  }

  moveProducts(market: MarketContext, from: Id<'Brand'>, to: Id<'Brand'>): Promise<number> {
    const moved = this.productCounts.get(`${market.marketId}:${from}`) ?? 0;
    this.productCounts.delete(`${market.marketId}:${from}`);
    this.productCounts.set(
      `${market.marketId}:${to}`,
      (this.productCounts.get(`${market.marketId}:${to}`) ?? 0) + moved,
    );
    return Promise.resolve(moved);
  }

  resolveMerged(
    _market: MarketContext,
    input: { readonly sources: readonly Id<'Brand'>[]; readonly target: Id<'Brand'> },
  ): Promise<void> {
    for (const row of this.candidates) {
      if (row.status === 'open' && input.sources.includes(row.brandId as Id<'Brand'>)) {
        row.status = 'resolved';
      }
    }
    return Promise.resolve();
  }

  dismissGroup(
    _market: MarketContext,
    input: { readonly groupKey: string },
  ): Promise<readonly Id<'Brand'>[]> {
    const resolved: Id<'Brand'>[] = [];
    for (const row of this.candidates) {
      if (row.groupKey === input.groupKey && row.status === 'open') {
        row.status = 'resolved';
        resolved.push(row.brandId as Id<'Brand'>);
      }
    }
    return Promise.resolve(resolved);
  }

  // --- BrandReader

  list(market: MarketContext, query: BrandListQuery): Promise<BrandListPage> {
    const sorted = this.#matching(market, query).sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
    const start =
      query.afterId === null ? 0 : sorted.findIndex((row) => row.id === query.afterId) + 1;
    const items = sorted.slice(start, start + query.limit);
    const more = sorted.length > start + query.limit;
    return Promise.resolve({ items, nextAfterId: more ? items[items.length - 1]!.id : null });
  }

  #matching(market: MarketContext, filter: BrandPageFilter): BrandState[] {
    const search = filter.search?.toLowerCase() ?? null;
    return [...this.brands.values()]
      .filter((row) => filter.ids == null || filter.ids.includes(row.id))
      .filter((row) => filter.status === null || row.status === filter.status)
      .filter((row) => !filter.onlyWithoutLogo || row.logoImageId === null)
      .filter((row) => !filter.onlyProposedBySellers || row.proposedBySellerId !== null)
      .filter(
        (row) =>
          !filter.onlyWithoutProducts ||
          (this.productCounts.get(`${market.marketId}:${row.id}`) ?? 0) === 0,
      )
      .filter((row) => filter.originCountry === null || row.originCountry === filter.originCountry)
      .filter(
        (row) =>
          filter.createdFrom === null ||
          Temporal.Instant.compare(row.createdAt, filter.createdFrom) >= 0,
      )
      .filter(
        (row) =>
          filter.createdTo === null ||
          Temporal.Instant.compare(row.createdAt, filter.createdTo) < 0,
      )
      .filter(
        (row) =>
          search === null ||
          row.name.toLowerCase().includes(search) ||
          row.slug.includes(search) ||
          this.#aliasesOf(row.id).some((alias) => alias.toLowerCase().includes(search)),
      );
  }

  page(market: MarketContext, query: BrandPageQuery): Promise<readonly BrandState[]> {
    const sign = query.direction === 'asc' ? 1 : -1;
    if (query.sort === 'products') {
      const count = (row: BrandState): number =>
        this.productCounts.get(`${market.marketId}:${row.id}`) ?? 0;
      const byCount = this.#matching(market, query).sort(
        (a, b) =>
          sign * (count(a) - count(b)) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
      );
      return Promise.resolve(byCount.slice(query.offset, query.offset + query.limit));
    }
    const keyOf = (row: BrandState): string =>
      query.sort === 'name'
        ? row.name
        : query.sort === 'status'
          ? row.status
          : query.sort === 'created'
            ? row.createdAt.toString()
            : row.updatedAt.toString();
    const sorted = this.#matching(market, query).sort(
      (a, b) => sign * (keyOf(a).localeCompare(keyOf(b)) || a.id.localeCompare(b.id)),
    );
    return Promise.resolve(sorted.slice(query.offset, query.offset + query.limit));
  }

  count(market: MarketContext, filter: BrandPageFilter): Promise<number> {
    return Promise.resolve(this.#matching(market, filter).length);
  }

  rowStats(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, BrandRowStats>> {
    return Promise.resolve(
      new Map(
        ids.map((id) => [
          id,
          {
            productCount: this.productCounts.get(`${market.marketId}:${id}`) ?? 0,
            sellerCount: this.sellerCounts.get(`${market.marketId}:${id}`) ?? 0,
            aliasCount: this.#aliasesOf(id).length,
          },
        ]),
      ),
    );
  }

  byIds(_market: MarketContext, ids: readonly Id<'Brand'>[]): Promise<readonly BrandState[]> {
    // Reversed on purpose: the port promises no order, so the use case must re-order the rows.
    return Promise.resolve(
      ids
        .flatMap((id) => {
          const state = this.brands.get(id);
          return state === undefined ? [] : [state];
        })
        .reverse(),
    );
  }

  detail(market: MarketContext, id: Id<'Brand'>): Promise<BrandDetailRecord | null> {
    const brand = this.brands.get(id);
    if (brand === undefined) return Promise.resolve(null);
    return Promise.resolve({
      brand,
      aliases: this.#aliasesOf(id),
      productCount: this.productCounts.get(`${market.marketId}:${id}`) ?? 0,
    });
  }

  mergeQueue(market: MarketContext, limit: number): Promise<readonly MergeQueueRecord[]> {
    const keys = [
      ...new Set(this.candidates.filter((row) => row.status === 'open').map((row) => row.groupKey)),
    ].slice(0, limit);
    return Promise.resolve(
      keys.map((groupKey) => ({
        groupKey,
        brands: this.candidates
          .filter((row) => row.status === 'open' && row.groupKey === groupKey)
          .map((row) => ({
            brand: this.brands.get(row.brandId)!,
            productCount: this.productCounts.get(`${market.marketId}:${row.brandId}`) ?? 0,
          })),
      })),
    );
  }

  publicBySlug(market: MarketContext, slug: string): Promise<PublicBrandRecord | null> {
    const brand = [...this.brands.values()].find((row) => row.slug === slug);
    if (brand === undefined || brand.status !== 'active') return Promise.resolve(null);
    return Promise.resolve({
      brand,
      liveProductCount: this.liveCounts.get(`${market.marketId}:${brand.id}`) ?? 0,
    });
  }

  liveProductIds(
    market: MarketContext,
    slug: string,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const brand = [...this.brands.values()].find((row) => row.slug === slug);
    if (brand === undefined || brand.status !== 'active') return Promise.resolve([]);
    return Promise.resolve(
      (this.liveProducts.get(`${market.marketId}:${brand.id}`) ?? []).slice(0, limit),
    );
  }

  liveProductIdsById(
    market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly Id<'Product'>[]> {
    const brand = this.brands.get(brandId);
    if (brand === undefined || brand.status !== 'active') return Promise.resolve([]);
    return Promise.resolve(
      (this.liveProducts.get(`${market.marketId}:${brand.id}`) ?? []).slice(0, limit),
    );
  }

  liveBrandsByIds(
    market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<readonly BrandState[]> {
    return Promise.resolve(
      [...new Set(ids)].flatMap((id) => {
        const brand = this.brands.get(id);
        const live = this.liveProducts.get(`${market.marketId}:${id}`) ?? [];
        return brand !== undefined && brand.status === 'active' && live.length > 0 ? [brand] : [];
      }),
    );
  }

  brandIdsOfLiveProducts(
    market: MarketContext,
    productIds: readonly Id<'Product'>[],
  ): Promise<ReadonlyMap<Id<'Product'>, Id<'Brand'>>> {
    const answer = new Map<Id<'Product'>, Id<'Brand'>>();
    for (const brand of this.brands.values()) {
      if (brand.status !== 'active') continue;
      for (const productId of this.liveProducts.get(`${market.marketId}:${brand.id}`) ?? []) {
        if (productIds.includes(productId)) answer.set(productId, brand.id);
      }
    }
    return Promise.resolve(answer);
  }

  publicActive(_market: MarketContext, limit: number): Promise<readonly BrandState[]> {
    return Promise.resolve(
      [...this.brands.values()]
        .filter((row) => row.status === 'active')
        .sort((a, b) => a.name.localeCompare(b.name))
        .slice(0, limit),
    );
  }

  sellerHasOwnBrandProduct(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean> {
    return Promise.resolve(this.ownBrandSellers.has(`${market.marketId}:${sellerId}`));
  }

  proposalsBy(
    _market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly BrandState[]> {
    return Promise.resolve(
      [...this.brands.values()]
        .filter((row) => row.proposedBySellerId === sellerId)
        .sort(
          (a, b) => Temporal.Instant.compare(b.createdAt, a.createdAt) || (a.id < b.id ? 1 : -1),
        )
        .slice(0, limit),
    );
  }

  // BrandPicker (brands v2 phase 4): active brands only, the database's contains and order.
  findActive(
    _market: MarketContext,
    search: string | null,
    limit: number,
  ): Promise<readonly BrandPickCandidate[]> {
    const typed = search?.toLowerCase() ?? null;
    const rows = [...this.brands.values()]
      .filter((row) => row.status === 'active')
      .filter(
        (row) =>
          typed === null ||
          row.name.toLowerCase().includes(typed) ||
          row.slug.includes(typed) ||
          this.#aliasesOf(row.id).some((alias) => alias.toLowerCase().includes(typed)),
      )
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : 1))
      .slice(0, limit);
    return Promise.resolve(rows.map((brand) => ({ brand, aliases: this.#aliasesOf(brand.id) })));
  }

  resolve(_market: MarketContext, value: string): Promise<BrandState | null> {
    const name = value.replace(/\s+/gu, ' ').trim();
    const active = [...this.brands.values()].filter((row) => row.status === 'active');
    const exact = active.find((row) => row.name === name);
    if (exact !== undefined) return Promise.resolve(exact);
    const bySlug = active.find((row) => row.slug === name);
    if (bySlug !== undefined) return Promise.resolve(bySlug);
    const insensitive = active.filter((row) => row.name.toLowerCase() === name.toLowerCase());
    if (insensitive.length === 1) return Promise.resolve(insensitive[0]!);
    if (insensitive.length > 1) return Promise.resolve(null);
    const owner = this.aliases.get(name.toLowerCase());
    return Promise.resolve(active.find((row) => row.id === owner) ?? null);
  }

  #aliasesOf(brandId: string): string[] {
    return [...this.aliases.entries()]
      .filter(([, owner]) => owner === brandId)
      .map(([key]) => this.spellings.get(key)!)
      .sort();
  }
}

/** A brand row for a test: defaults to an active brand of the given name. */
export function brandState(
  id: Id<'Brand'>,
  name: string,
  overrides: Partial<BrandState> = {},
): BrandState {
  const at = Temporal.Instant.from('2026-10-28T00:00:00Z');
  return {
    id,
    slug: name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, ''),
    name,
    nameKey: brandNameKey(name),
    logoImageId: null,
    logoAlt: null,
    headerImageId: null,
    summary: null,
    originCountry: null,
    status: 'active',
    proposedBySellerId: null,
    approvedBy: null,
    mergedIntoId: null,
    archiveReason: null,
    createdAt: at,
    updatedAt: at,
    version: 1,
    ...overrides,
  };
}

/** In-memory brand pictures: what the upload stored, and the facts a brand save checks. */
export class MemoryBrandImages implements BrandImageStore {
  readonly images = new Map<string, NewBrandImage>();
  failInsert = false;

  /** A picture as if it had been uploaded, with no renditions. */
  seed(id: string, slot: 'logo' | 'header', width = 256, height = 128): void {
    this.images.set(id, {
      id: id as Id<'BrandImage'>,
      slot,
      uploaderAccountId: '00000000-0000-7000-8000-000000000001' as Id<'Account'>,
      width,
      height,
      uploadedBytes: 1,
      createdAt: Temporal.Instant.from('2026-12-19T00:00:00Z'),
      renditions: [],
    });
  }

  insert(_market: MarketContext, image: NewBrandImage): Promise<void> {
    if (this.failInsert) return Promise.reject(new Error('insert failed'));
    this.images.set(image.id, image);
    return Promise.resolve();
  }

  facts(
    _market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, BrandImageFacts>> {
    const found = new Map<string, BrandImageFacts>();
    for (const id of ids) {
      const image = this.images.get(id);
      if (image !== undefined) {
        found.set(id, { id, slot: image.slot, width: image.width, height: image.height });
      }
    }
    return Promise.resolve(found);
  }

  rendition(
    _market: MarketContext,
    imageId: Id<'BrandImage'>,
    size: BrandImageSize,
    format: BrandImageFormat,
  ): Promise<StoredBrandRendition | null> {
    const image = this.images.get(imageId);
    return Promise.resolve(
      image?.renditions.find((entry) => entry.size === size && entry.format === format) ?? null,
    );
  }
}

/** Unlinked products as rows of (text, seller); a link marks them linked. */
export class MemoryUnlinkedBrandNames implements UnlinkedBrandNamesStore {
  products: { text: string; seller: string | null; brandId: string | null }[] = [];
  readonly ignoredRows = new Map<string, IgnoredNameRecord & { id: string }>();
  closest = new Map<string, BrandState>();

  textRows(_market: MarketContext, limit: number): Promise<readonly UnlinkedTextRow[]> {
    const rows = new Map<string, UnlinkedTextRow>();
    for (const product of this.products.filter((one) => one.brandId === null)) {
      const key = `${product.text}|${product.seller ?? ''}`;
      const found = rows.get(key);
      rows.set(key, {
        nameKey: brandNameKey(product.text),
        text: product.text,
        sellerId: product.seller,
        productCount: (found?.productCount ?? 0) + 1,
      });
    }
    return Promise.resolve([...rows.values()].slice(0, limit));
  }
  ignored(): Promise<ReadonlyMap<string, IgnoredNameRecord>> {
    return Promise.resolve(new Map(this.ignoredRows));
  }
  closestBrands(
    _market: MarketContext,
    groups: readonly { readonly nameKey: string }[],
  ): Promise<ReadonlyMap<string, BrandState>> {
    return Promise.resolve(
      new Map(
        groups.flatMap((group) => {
          const brand = this.closest.get(group.nameKey);
          return brand === undefined ? [] : [[group.nameKey, brand] as const];
        }),
      ),
    );
  }
  spellingsOf(_market: MarketContext, nameKey: string): Promise<readonly string[]> {
    return Promise.resolve(
      [
        ...new Set(
          this.products
            .filter((one) => one.brandId === null && brandNameKey(one.text) === nameKey)
            .map((one) => one.text),
        ),
      ].sort(),
    );
  }
  linkByKey(_market: MarketContext, brandId: Id<'Brand'>, nameKey: string): Promise<number> {
    let count = 0;
    for (const product of this.products) {
      if (product.brandId === null && brandNameKey(product.text) === nameKey) {
        product.brandId = brandId;
        count += 1;
      }
    }
    return Promise.resolve(count);
  }
  ignore(
    _market: MarketContext,
    names: readonly { readonly id: string; readonly nameKey: string; readonly name: string }[],
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]> {
    const fresh = names.filter((name) => !this.ignoredRows.has(name.nameKey));
    for (const name of fresh) {
      this.ignoredRows.set(name.nameKey, { ...name, ignoredAt: '2026-12-19T10:00:00Z' });
    }
    return Promise.resolve(fresh.map(({ id: rowId, nameKey }) => ({ id: rowId, nameKey })));
  }
  unignore(
    _market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<readonly { readonly id: string; readonly nameKey: string }[]> {
    const gone = nameKeys.flatMap((key) => {
      const row = this.ignoredRows.get(key);
      if (row === undefined) return [];
      this.ignoredRows.delete(key);
      return [{ id: row.id, nameKey: key }];
    });
    return Promise.resolve(gone);
  }
}
