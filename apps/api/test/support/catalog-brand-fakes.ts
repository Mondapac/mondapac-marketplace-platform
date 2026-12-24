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
  BrandTextMark,
  BrandTextRecord,
  MergeQueueRecord,
  PublicBrandRecord,
} from '../../src/modules/catalog/application/ports/brand.reader';
import type {
  BrandImageFacts,
  BrandImageStore,
  NewBrandImage,
  StoredBrandRendition,
} from '../../src/modules/catalog/application/ports/brand-image.store';
import type { BrandSpellings } from '../../src/modules/catalog/domain/brand-similarity';
import type { BrandRepository } from '../../src/modules/catalog/application/ports/brand.repository';
import type {
  BrandMergeRecord,
  BrandMergeRun,
  BrandMergeStore,
  DueBrandMergeNotice,
} from '../../src/modules/catalog/application/ports/brand-merge.store';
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
  /** `${marketId}:${brandId}` -> the texts its published products typed. */
  readonly typedTexts = new Map<string, { text: string; count: number }[]>();
  /** brand id -> the spellings an archive set aside (brands upgrade PR 2.3). */
  readonly aside = new Map<string, string[]>();
  /** brand id -> its translations by language (brands upgrade PR 3.1). */
  readonly texts = new Map<string, Map<string, BrandTextRecord>>();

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
    this.typedTexts.clear();
    this.aside.clear();
    this.texts.clear();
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

  textsOf(_market: MarketContext, brandId: Id<'Brand'>): Promise<readonly BrandTextRecord[]> {
    return Promise.resolve(this.#textsOf(brandId));
  }

  saveText(_market: MarketContext, brandId: Id<'Brand'>, text: BrandTextRecord): Promise<void> {
    const own = this.texts.get(brandId) ?? new Map<string, BrandTextRecord>();
    this.texts.set(brandId, own.set(text.locale, text));
    return Promise.resolve();
  }

  /** A stored translation, made from an older source text unless a fingerprint is given. */
  seedText(brandId: string, locale: string, summary: string, sourceFingerprint = 'older'): void {
    const at = Temporal.Instant.from('2026-12-24T00:00:00Z');
    const own = this.texts.get(brandId) ?? new Map<string, BrandTextRecord>();
    const updatedBy = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;
    own.set(locale, { locale, summary, sourceFingerprint, updatedAt: at, updatedBy });
    this.texts.set(brandId, own);
  }

  removeTexts(
    _market: MarketContext,
    brandId: Id<'Brand'>,
    locales: readonly string[],
  ): Promise<void> {
    for (const locale of locales) this.texts.get(brandId)?.delete(locale);
    return Promise.resolve();
  }

  textMarks(
    _market: MarketContext,
    ids: readonly Id<'Brand'>[],
  ): Promise<ReadonlyMap<Id<'Brand'>, readonly BrandTextMark[]>> {
    return Promise.resolve(new Map(ids.map((id) => [id, this.#textsOf(id)])));
  }

  #textsOf(brandId: string): BrandTextRecord[] {
    return [...(this.texts.get(brandId)?.values() ?? [])].sort((a, b) =>
      a.locale < b.locale ? -1 : 1,
    );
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
  ): Promise<{ readonly linked: number; readonly more: boolean; readonly ids: readonly string[] }> {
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
    const ids = Array.from({ length: linked }, (_, index) => `linked-${brandId}-${index}`);
    return Promise.resolve({ linked, more, ids });
  }

  unbrandedTexts(
    market: MarketContext,
    spellings: readonly string[],
  ): Promise<readonly { readonly text: string; readonly count: number }[]> {
    const keys = spellings.map(brandNameKey);
    return Promise.resolve(
      this.#unbrandedOf(market).filter(({ text }) => keys.includes(brandNameKey(text))),
    );
  }

  #unbrandedOf(market: MarketContext): { text: string; count: number }[] {
    const own = `${market.marketId}:`;
    return [...this.unbranded].flatMap(([key, count]) =>
      key.startsWith(own) ? [{ text: key.slice(own.length), count }] : [],
    );
  }

  linkedTexts(
    market: MarketContext,
    id: Id<'Brand'>,
  ): Promise<readonly { readonly text: string; readonly count: number }[]> {
    return Promise.resolve(this.typedTexts.get(`${market.marketId}:${id}`) ?? []);
  }

  openUnlinkedTexts(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<
    readonly { readonly nameKey: string; readonly text: string; readonly count: number }[]
  > {
    const rows = this.#unbrandedOf(market).map((row) => ({
      ...row,
      nameKey: brandNameKey(row.text),
    }));
    return Promise.resolve(rows.filter((row) => nameKeys.includes(row.nameKey)));
  }

  setAliasesAside(_market: MarketContext, brandId: Id<'Brand'>): Promise<number> {
    const own = this.#aliasesOf(brandId);
    for (const alias of own) {
      this.aliases.delete(alias.toLowerCase());
      this.spellings.delete(alias.toLowerCase());
    }
    if (own.length > 0) this.aside.set(brandId, own);
    return Promise.resolve(own.length);
  }

  asideAliasesOf(_market: MarketContext, brandId: Id<'Brand'>): Promise<readonly string[]> {
    return Promise.resolve([...(this.aside.get(brandId) ?? [])].sort());
  }

  takeAsideAliases(
    _market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly only?: readonly string[];
    },
  ): Promise<{ readonly moved: number; readonly taken: number }> {
    const own = this.aside.get(input.from) ?? [];
    const wanted = own.filter((alias) => input.only === undefined || input.only.includes(alias));
    let moved = 0;
    for (const alias of wanted) {
      if (this.aliases.has(alias.toLowerCase())) continue;
      this.seedAlias(input.to, alias);
      moved += 1;
    }
    this.aside.set(
      input.from,
      own.filter((alias) => !wanted.includes(alias)),
    );
    return Promise.resolve({ moved, taken: wanted.length - moved });
  }

  dropAsideAliases(
    _market: MarketContext,
    brandId: Id<'Brand'>,
    aliases: readonly string[],
  ): Promise<number> {
    const own = this.aside.get(brandId) ?? [];
    const left = own.filter((alias) => !aliases.includes(alias));
    this.aside.set(brandId, left);
    return Promise.resolve(own.length - left.length);
  }

  /** The unlinked products wait with the brand's own name as their text. */
  unlinkProducts(market: MarketContext, brandId: Id<'Brand'>): Promise<number> {
    const counted = `${market.marketId}:${brandId}`;
    const count = this.productCounts.get(counted) ?? 0;
    this.productCounts.delete(counted);
    this.sellerCounts.delete(counted);
    if (count > 0) {
      const key = `${market.marketId}:${this.brands.get(brandId)!.name.toLowerCase()}`;
      this.unbranded.set(key, (this.unbranded.get(key) ?? 0) + count);
    }
    return Promise.resolve(count);
  }

  /** Whole brands at a time: a product here is only a count. */
  async releaseArchivedProducts(market: MarketContext, limit: number): Promise<number> {
    let released = 0;
    for (const row of this.brands.values()) {
      if (released >= limit) break;
      if (row.status !== 'archived' || row.mergedIntoId !== null) continue;
      released += await this.unlinkProducts(market, row.id);
    }
    return released;
  }

  unlinkedByKeys(
    market: MarketContext,
    nameKeys: readonly string[],
  ): Promise<{ readonly products: number; readonly names: number }> {
    const found = new Map<string, number>();
    for (const [key, count] of this.unbranded) {
      const [marketId, ...text] = key.split(':');
      const nameKey = brandNameKey(text.join(':'));
      if (marketId !== market.marketId || !nameKeys.includes(nameKey)) continue;
      found.set(nameKey, (found.get(nameKey) ?? 0) + count);
    }
    return Promise.resolve({
      products: [...found.values()].reduce((sum, count) => sum + count, 0),
      names: found.size,
    });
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
    // As the database store: the target's own row settles when no one else in its group is open.
    const own = this.candidates.find(
      (row) => row.brandId === input.target && row.status === 'open',
    );
    if (
      own !== undefined &&
      !this.candidates.some(
        (row) => row.groupKey === own.groupKey && row.status === 'open' && row !== own,
      )
    ) {
      own.status = 'resolved';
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
      .filter(
        (row) =>
          filter.missingLocale === null ||
          (row.summaryLocale === filter.missingLocale
            ? row.summary === null
            : this.texts.get(row.id)?.has(filter.missingLocale) !== true),
      )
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

  activeSpellings(_market: MarketContext, limit: number): Promise<readonly BrandSpellings[]> {
    return Promise.resolve(
      [...this.brands.values()]
        .filter((row) => row.status === 'active')
        .slice(0, limit)
        .map((row) => ({ id: row.id, name: row.name, aliases: this.#aliasesOf(row.id) })),
    );
  }

  detail(market: MarketContext, id: Id<'Brand'>): Promise<BrandDetailRecord | null> {
    const brand = this.brands.get(id);
    if (brand === undefined) return Promise.resolve(null);
    return Promise.resolve({
      brand,
      aliases: this.#aliasesOf(id),
      archivedAliases: [...(this.aside.get(id) ?? [])].sort(),
      texts: this.#textsOf(id),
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
      texts: this.#textsOf(brand.id).map(({ locale, summary }) => ({ locale, summary })),
      liveProductCount: this.liveCounts.get(`${market.marketId}:${brand.id}`) ?? 0,
    });
  }

  mergedBySlug(_market: MarketContext, slug: string): Promise<BrandState | null> {
    const brand = [...this.brands.values()].find((row) => row.slug === slug);
    return Promise.resolve(
      brand?.status === 'archived' && brand.mergedIntoId !== null ? brand : null,
    );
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
    headerFocus: { x: 50, y: 50 },
    summary: null,
    summaryLocale: 'en',
    summaryChangedAt: null,
    seo: { title: null, description: null, noindex: false },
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

/** The Market's text languages for the brand use cases: English, with Persian and Arabic. */
export const brandLocales = (
  supported: readonly string[] = ['en', 'fa', 'ar'],
): { locales: () => { default: string; supported: readonly string[] } } => ({
  locales: () => ({ default: supported[0]!, supported }),
});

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

/**
 * In-memory {@link BrandMergeStore} over a {@link MemoryBrands} (brands upgrade PR 2.1): merges are
 * shared, runs and moves are kept per Market. Products are the brand store's per-Market counts,
 * so a move is a count; `kept` (products published again since) is set by a test through
 * `keepOnTarget`. The database rules it keeps: one open merge per source, the version checks.
 */
export class MemoryBrandMerges implements BrandMergeStore {
  readonly merges = new Map<string, BrandMergeRecord>();
  /** `${marketId}:${mergeId}` -> run. */
  readonly runs = new Map<string, BrandMergeRun & { marketId: string }>();
  /** run id -> { moved, linked }. */
  readonly moves = new Map<string, { moved: number; linked: number }>();
  /** run id -> how many moved products a later publish took away (they stay on the target). */
  readonly keepOnTarget = new Map<string, number>();

  constructor(private readonly brands: MemoryBrands) {}

  openMergeOf(
    _market: MarketContext,
    sourceBrandId: Id<'Brand'>,
  ): Promise<BrandMergeRecord | null> {
    return Promise.resolve(
      [...this.merges.values()].find(
        (merge) => merge.sourceBrandId === sourceBrandId && merge.undoneAt === null,
      ) ?? null,
    );
  }

  byId(_market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRecord | null> {
    return Promise.resolve(this.merges.get(mergeId) ?? null);
  }

  ofBrand(
    _market: MarketContext,
    brandId: Id<'Brand'>,
    limit: number,
  ): Promise<readonly BrandMergeRecord[]> {
    return Promise.resolve(
      [...this.merges.values()]
        .filter((merge) => merge.sourceBrandId === brandId || merge.targetBrandId === brandId)
        .sort((a, b) => b.mergedAt.epochMilliseconds - a.mergedAt.epochMilliseconds)
        .slice(0, limit),
    );
  }

  addMerge(_market: MarketContext, merge: BrandMergeRecord): Promise<void> {
    if (
      merge.undoneAt === null &&
      [...this.merges.values()].some(
        (other) => other.sourceBrandId === merge.sourceBrandId && other.undoneAt === null,
      )
    ) {
      return Promise.reject(new Error('brand_merges_open_source_key'));
    }
    this.merges.set(merge.id, merge);
    return Promise.resolve();
  }

  saveMerge(
    _market: MarketContext,
    merge: BrandMergeRecord,
    expectedVersion: number,
  ): Promise<void> {
    const stored = this.merges.get(merge.id);
    if (stored === undefined || stored.version !== expectedVersion) {
      return Promise.reject(new StaleAggregateError('brand-merge', merge.id));
    }
    this.merges.set(merge.id, merge);
    return Promise.resolve();
  }

  runOf(market: MarketContext, mergeId: Id<'BrandMerge'>): Promise<BrandMergeRun | null> {
    return Promise.resolve(this.runs.get(`${market.marketId}:${mergeId}`) ?? null);
  }

  runsOf(
    market: MarketContext,
    mergeIds: readonly Id<'BrandMerge'>[],
  ): Promise<readonly BrandMergeRun[]> {
    return Promise.resolve(
      mergeIds.flatMap((id) => {
        const run = this.runs.get(`${market.marketId}:${id}`);
        return run === undefined ? [] : [run];
      }),
    );
  }

  addRun(market: MarketContext, run: BrandMergeRun): Promise<void> {
    const key = `${market.marketId}:${run.mergeId}`;
    if (this.runs.has(key))
      return Promise.reject(new Error('brand_merge_runs_market_id_merge_id_key'));
    this.runs.set(key, { ...run, marketId: market.marketId });
    return Promise.resolve();
  }

  saveRun(market: MarketContext, run: BrandMergeRun, expectedVersion: number): Promise<void> {
    const key = `${market.marketId}:${run.mergeId}`;
    const stored = this.runs.get(key);
    if (stored === undefined || stored.version !== expectedVersion) {
      return Promise.reject(new StaleAggregateError('brand-merge-run', run.id));
    }
    this.runs.set(key, { ...run, marketId: market.marketId });
    return Promise.resolve();
  }

  async moveProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
    },
  ): Promise<number> {
    const moved = await this.brands.moveProducts(market, input.from, input.to);
    const row = this.moves.get(input.runId) ?? { moved: 0, linked: 0 };
    this.moves.set(input.runId, { ...row, moved: row.moved + moved });
    return moved;
  }

  recordLinked(
    _market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    productIds: readonly string[],
  ): Promise<void> {
    const row = this.moves.get(runId) ?? { moved: 0, linked: 0 };
    this.moves.set(runId, { ...row, linked: row.linked + productIds.length });
    return Promise.resolve();
  }

  returnProducts(
    market: MarketContext,
    input: {
      readonly runId: Id<'BrandMergeRun'>;
      readonly source: Id<'Brand'>;
      readonly target: Id<'Brand'>;
    },
  ): Promise<{ readonly back: number; readonly kept: number }> {
    const row = this.moves.get(input.runId) ?? { moved: 0, linked: 0 };
    const kept = Math.min(this.keepOnTarget.get(input.runId) ?? 0, row.moved);
    const backMoved = row.moved - kept;
    const counts = this.brands.productCounts;
    const target = `${market.marketId}:${input.target}`;
    const source = `${market.marketId}:${input.source}`;
    counts.set(target, Math.max(0, (counts.get(target) ?? 0) - backMoved - row.linked));
    counts.set(source, (counts.get(source) ?? 0) + backMoved);
    this.moves.delete(input.runId);
    return Promise.resolve({ back: backMoved + row.linked, kept });
  }

  returnable(
    _market: MarketContext,
    input: { readonly runId: Id<'BrandMergeRun'>; readonly target: Id<'Brand'> },
  ): Promise<{ readonly back: number; readonly total: number }> {
    const row = this.moves.get(input.runId) ?? { moved: 0, linked: 0 };
    const total = row.moved + row.linked;
    return Promise.resolve({
      back: total - Math.min(this.keepOnTarget.get(input.runId) ?? 0, row.moved),
      total,
    });
  }

  reopenCandidates(_market: MarketContext, brandIds: readonly Id<'Brand'>[]): Promise<number> {
    let count = 0;
    for (const row of this.brands.candidates) {
      if (row.status === 'resolved' && brandIds.includes(row.brandId as Id<'Brand'>)) {
        row.status = 'open';
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  openCandidates(
    _market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<readonly Id<'Brand'>[]> {
    return Promise.resolve(
      this.brands.candidates
        .filter((row) => row.status === 'open' && brandIds.includes(row.brandId as Id<'Brand'>))
        .map((row) => row.brandId as Id<'Brand'>),
    );
  }

  openGroupOf(_market: MarketContext, brandId: Id<'Brand'>): Promise<readonly Id<'Brand'>[]> {
    const own = this.brands.candidates.find(
      (row) => row.brandId === brandId && row.status === 'open',
    );
    if (own === undefined) return Promise.resolve([]);
    return Promise.resolve(
      this.brands.candidates
        .filter((row) => row.groupKey === own.groupKey && row.status === 'open')
        .map((row) => row.brandId as Id<'Brand'>),
    );
  }

  productStats(
    market: MarketContext,
    brandIds: readonly Id<'Brand'>[],
  ): Promise<{
    readonly byBrand: ReadonlyMap<string, { readonly products: number; readonly sellers: number }>;
    readonly sellers: number;
  }> {
    const byBrand = new Map<string, { products: number; sellers: number }>();
    let sellers = 0;
    for (const id of brandIds) {
      const products = this.brands.productCounts.get(`${market.marketId}:${id}`) ?? 0;
      const count = this.brands.sellerCounts.get(`${market.marketId}:${id}`) ?? 0;
      byBrand.set(id, { products, sellers: count });
      sellers += count;
    }
    return Promise.resolve({ byBrand, sellers });
  }

  returnAliases(
    _market: MarketContext,
    input: {
      readonly from: Id<'Brand'>;
      readonly to: Id<'Brand'>;
      readonly aliases: readonly string[];
    },
  ): Promise<number> {
    let count = 0;
    for (const alias of input.aliases) {
      const key = alias.toLowerCase();
      if (this.brands.aliases.get(key) === input.from && this.brands.spellings.get(key) === alias) {
        this.brands.aliases.set(key, input.to);
        count += 1;
      }
    }
    return Promise.resolve(count);
  }

  dueNotices(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly DueBrandMergeNotice[]> {
    return Promise.resolve(
      [...this.runs.values()]
        .filter(
          (run) =>
            run.marketId === market.marketId &&
            run.noticeState === 'pending' &&
            run.noticeDueAt !== null &&
            run.noticeDueAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map((run) => ({
          runId: run.id,
          runVersion: run.version,
          sourceBrandId: this.merges.get(run.mergeId)!.sourceBrandId,
        })),
    );
  }

  markNoticeSent(
    market: MarketContext,
    runId: Id<'BrandMergeRun'>,
    expectedVersion: number,
  ): Promise<boolean> {
    for (const [key, run] of this.runs) {
      if (
        run.id === runId &&
        run.marketId === market.marketId &&
        run.version === expectedVersion &&
        run.noticeState === 'pending'
      ) {
        this.runs.set(key, { ...run, noticeState: 'sent', version: run.version + 1 });
        return Promise.resolve(true);
      }
    }
    return Promise.resolve(false);
  }

  purgeMoves(market: MarketContext, now: Temporal.Instant, runs: number): Promise<number> {
    let cleared = 0;
    for (const run of this.runs.values()) {
      if (cleared >= runs) break;
      if (
        run.marketId === market.marketId &&
        run.undoUntil.epochMilliseconds < now.epochMilliseconds &&
        this.moves.has(run.id)
      ) {
        this.moves.delete(run.id);
        cleared += 1;
      }
    }
    return Promise.resolve(cleared);
  }

  reset(): void {
    this.merges.clear();
    this.runs.clear();
    this.moves.clear();
    this.keepOnTarget.clear();
  }
}
