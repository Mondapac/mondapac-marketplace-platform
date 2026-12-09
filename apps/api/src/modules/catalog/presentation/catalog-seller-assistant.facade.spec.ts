import type { CallContext } from '@mondapac/shared-kernel';
import type { OwnOfferRead } from '../application/use-cases/own-offer-read.use-case';
import type { OwnOffersList } from '../application/use-cases/own-offers-list.use-case';
import { csvParser } from '../domain/platform-import/import-file';
import {
  CatalogSellerAssistantFacadeImplementation,
  SELLER_ASSISTANT_OFFER_ROWS,
} from './catalog-seller-assistant.facade';

const CONTEXT = { correlationId: 'seller-assistant-facade' } as unknown as CallContext;
type Search = ConstructorParameters<typeof CatalogSellerAssistantFacadeImplementation>[2];
const NO_SEARCH = { execute: () => Promise.reject(new Error('not used')) } as unknown as Search;
const OFFER = '0190a000-0000-7000-8000-0000000000f1';

const view = (index: number) => ({
  offerId: `${OFFER.slice(0, -2)}${index.toString().padStart(2, '0')}`,
  productId: '0190a000-0000-7000-8000-0000000000a1',
  product: {
    productCode: 'P-1',
    typeCode: 'food',
    name: 'Lamb',
    scope: 'PLATFORM',
    primaryImageId: null,
  },
  sellerSku: `SKU-${index.toString()}`,
  conditionCode: 'new',
  description: { en: 'Fresh lamb' },
  status: 'published',
  listed: true,
  offSaleCauses: [],
  handling: null,
  attestationRecorded: false,
  submittedAt: null,
  firstPublishedAt: null,
  createdAt: '2026-12-01T00:00:00Z',
  version: 3,
  actions: ['open'],
});

describe('CatalogSellerAssistantFacadeImplementation', () => {
  it("lists through the seller's own list use case with the caller's context, at most 10 rows", async () => {
    const calls: unknown[] = [];
    const list = {
      execute: (context: CallContext, input: unknown) => {
        calls.push([context, input]);
        return Promise.resolve({
          ok: true,
          value: {
            items: Array.from({ length: 25 }, (_, index) => view(index)),
            counts: { draft: 1, pendingFirstPublish: 0, changesNeeded: 2, published: 25, all: 28 },
            total: 28,
            page: 1,
            pageSize: 25,
            paging: 'pages',
            hasNext: true,
          },
        });
      },
    } as unknown as OwnOffersList;
    const facade = new CatalogSellerAssistantFacadeImplementation(
      list,
      {} as OwnOfferRead,
      NO_SEARCH,
      [],
    );
    const result = await facade.ownOffers(CONTEXT, { text: 'lamb', status: 'published' });
    expect(calls).toEqual([[CONTEXT, { page: 1, pageSize: 25, q: 'lamb', status: 'published' }]]);
    expect(result.ok && result.value.items).toHaveLength(SELLER_ASSISTANT_OFFER_ROWS);
    // Codes and names only: no description, version or actions leave catalog.
    expect(result.ok && result.value.items[0]).toEqual({
      offerId: view(0).offerId,
      productName: 'Lamb',
      sellerSku: 'SKU-0',
      status: 'published',
      listed: true,
      offSaleCauses: [],
    });
  });

  it("reads one offer with the seller's reasons and the take-down code, dropping the note", async () => {
    const read = {
      execute: (context: CallContext, input: unknown) => {
        expect(context).toBe(CONTEXT);
        expect(input).toEqual({ offerId: OFFER });
        return Promise.resolve({
          ok: true,
          value: {
            ...view(1),
            status: 'changes-needed',
            pendingChange: {
              status: 'changes-requested',
              reasons: ['contact-text', 'held-for-review'],
              decisionNote: 'Call me on 0400 000 000',
              fields: { price: 1200 },
            },
            takeDown: { reasonCode: 'description-claim', at: '2026-12-06T00:00:00Z' },
          },
        });
      },
    } as unknown as OwnOfferRead;
    const facade = new CatalogSellerAssistantFacadeImplementation(
      {} as OwnOffersList,
      read,
      NO_SEARCH,
      [],
    );
    const result = await facade.ownOffer(CONTEXT, OFFER);
    expect(result).toEqual({
      ok: true,
      value: {
        offerId: view(1).offerId,
        productName: 'Lamb',
        sellerSku: 'SKU-1',
        status: 'changes-needed',
        listed: true,
        offSaleCauses: [],
        heldChange: { status: 'changes-requested', reasons: ['contact-text', 'held-for-review'] },
        takeDownReason: 'description-claim',
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/0400|1200|note/);
  });

  it.each([
    ['access.denied', 'access.denied'],
    ['access.seller-not-approved', 'access.denied'],
    ['offer.not-found', 'offer.not-found'],
    ['validation.failed', 'offer.not-found'],
    ['access.unavailable', 'catalog.unavailable'],
  ])('answers the use case refusal %s as %s', async (from, to) => {
    const read = {
      execute: () => Promise.resolve({ ok: false, error: { code: from } }),
    } as unknown as OwnOfferRead;
    const facade = new CatalogSellerAssistantFacadeImplementation(
      {} as OwnOffersList,
      read,
      NO_SEARCH,
      [],
    );
    expect(await facade.ownOffer(CONTEXT, OFFER)).toEqual({ ok: false, error: { code: to } });
  });

  describe('price list matching', () => {
    const product = (code: string, selling = false) => ({
      productId: `id-${code}`,
      productCode: code,
      name: `Name ${code}`,
      brandName: 'Brand',
      categoryId: 'cat',
      categoryName: 'Rice',
      variantCount: 1,
      alreadySelling: selling,
      primaryImageId: 'img',
    });

    it("reads a CSV with catalog's reader and its row limit, and refuses a bigger table", async () => {
      const facade = new CatalogSellerAssistantFacadeImplementation(
        {} as OwnOffersList,
        {} as OwnOfferRead,
        NO_SEARCH,
        [csvParser],
      );
      const bytes = Buffer.from('Barcode,Price\n9300675024235,18.50\n9300675024236,3\n');
      const ok = await facade.readTable(bytes, 5);
      expect(ok).toEqual({
        ok: true,
        value: {
          header: ['Barcode', 'Price'],
          rows: [
            { line: 2, cells: ['9300675024235', '18.50'] },
            { line: 3, cells: ['9300675024236', '3'] },
          ],
        },
      });
      expect(await facade.readTable(bytes, 1)).toEqual({
        ok: false,
        error: { code: 'file.too-many-rows' },
      });
      expect(await facade.readTable(new Uint8Array(0), 5)).toEqual({
        ok: false,
        error: { code: 'file.empty' },
      });
      expect(await facade.readTable(new Uint8Array(6 * 1024 * 1024).fill(65), 5)).toEqual({
        ok: false,
        error: { code: 'file.too-large' },
      });
    });

    it("matches barcodes and names through the seller's search with the caller's context", async () => {
      const calls: unknown[] = [];
      const search = {
        execute: (context: CallContext, input: { q?: string; barcodes?: string[] }) => {
          calls.push([context, input]);
          return Promise.resolve({
            ok: true,
            value: {
              items: [product('A'), product('B'), product('C'), product('D')],
              total: 4,
              notice: null,
              barcodeResults: (input.barcodes ?? []).map((barcode) => ({
                input: barcode,
                status: 'found',
                product: product('A', true),
              })),
            },
          });
        },
      } as unknown as Search;
      const facade = new CatalogSellerAssistantFacadeImplementation(
        {} as OwnOffersList,
        {} as OwnOfferRead,
        search,
        [],
      );
      const result = await facade.matchProducts(CONTEXT, {
        barcodes: ['9300675024235'],
        names: ['Basmati'],
      });
      expect(calls).toEqual([
        [CONTEXT, { barcodes: ['9300675024235'] }],
        [CONTEXT, { q: 'Basmati' }],
      ]);
      expect(result.ok && result.value.names[0]?.candidates).toHaveLength(3);
      expect(result.ok && result.value.names[0]?.total).toBe(4);
      // No image id, variant count or category id leaves catalog.
      expect(result.ok && result.value.barcodes[0]?.product).toEqual({
        productId: 'id-A',
        productCode: 'A',
        name: 'Name A',
        brandName: 'Brand',
        categoryName: 'Rice',
        alreadySelling: true,
      });
    });

    it('answers a refusal of the search as a code, and refuses a call that is too big', async () => {
      const denied = {
        execute: () => Promise.resolve({ ok: false, error: { code: 'access.denied' } }),
      } as unknown as Search;
      const facade = new CatalogSellerAssistantFacadeImplementation(
        {} as OwnOffersList,
        {} as OwnOfferRead,
        denied,
        [],
      );
      expect(await facade.matchProducts(CONTEXT, { barcodes: ['1'], names: [] })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      const big = Array.from({ length: 201 }, (_, i) => `${i}`);
      expect((await facade.matchProducts(CONTEXT, { barcodes: big, names: [] })).ok).toBe(false);
    });

    it('finds own offers by exact SKU, in any letter case, and leaves out unclear ones', async () => {
      const pages: Record<string, unknown[]> = {
        'SKU-1': [view(1)],
        'sku-2': [view(2), { ...view(2), offerId: 'other' }],
        'SKU-30': [view(3)],
      };
      const list = {
        execute: (_context: CallContext, input: { q: string }) =>
          Promise.resolve({ ok: true, value: { items: pages[input.q] ?? [], counts: {} } }),
      } as unknown as OwnOffersList;
      const facade = new CatalogSellerAssistantFacadeImplementation(
        list,
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      const result = await facade.matchOwnSkus(CONTEXT, ['sku-1'.toUpperCase(), 'sku-2', 'SKU-30']);
      expect(result.ok && result.value).toEqual([
        { sku: 'SKU-1', offerId: view(1).offerId, productName: 'Lamb' },
      ]);
    });
  });

  describe('bulk edit selection', () => {
    const pagedList = (total: number, calls: unknown[], failOn?: number) =>
      ({
        execute: (context: CallContext, input: { page: number; pageSize: number }) => {
          calls.push([context, input]);
          if (input.page === failOn) {
            return Promise.resolve({ ok: false, error: { code: 'access.seller-not-approved' } });
          }
          const start = (input.page - 1) * input.pageSize;
          const count = Math.max(0, Math.min(input.pageSize, total - start));
          return Promise.resolve({
            ok: true,
            value: {
              items: Array.from({ length: count }, (_, i) => ({
                ...view(0),
                offerId: `o${start + i}`,
              })),
              counts: {},
              total,
              page: input.page,
              pageSize: input.pageSize,
              paging: 'pages',
              hasNext: start + count < total,
            },
          });
        },
      }) as unknown as OwnOffersList;

    it("pages through the seller's own list with its search, in its order, up to the cap", async () => {
      const calls: unknown[] = [];
      const facade = new CatalogSellerAssistantFacadeImplementation(
        pagedList(250, calls),
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      const result = await facade.selectOwnOffers(
        CONTEXT,
        { text: 'rice', status: 'published' },
        2000,
      );
      expect(result.ok && result.value.total).toBe(250);
      expect(result.ok && result.value.offerIds).toHaveLength(250);
      expect(result.ok && result.value.offerIds[249]).toBe('o249');
      expect(calls).toEqual(
        [1, 2, 3].map((page) => [
          CONTEXT,
          {
            page,
            pageSize: 100,
            paging: 'pages',
            sort: 'created',
            direction: 'desc',
            q: 'rice',
            status: 'published',
          },
        ]),
      );
      const capped = await facade.selectOwnOffers(CONTEXT, { text: null, status: null }, 150);
      expect(capped.ok && capped.value).toMatchObject({ total: 250 });
      expect(capped.ok && capped.value.offerIds).toHaveLength(150);
    });

    it('answers a refusal of the list as a code', async () => {
      const facade = new CatalogSellerAssistantFacadeImplementation(
        pagedList(250, [], 2),
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      expect(await facade.selectOwnOffers(CONTEXT, { text: null, status: null }, 2000)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });

  describe('ownTodayOffers', () => {
    const counts = { draft: 5, pendingFirstPublish: 3, changesNeeded: 1, published: 120, all: 129 };
    const todayList = (offSalePages: readonly (readonly string[][])[], calls: unknown[]) =>
      ({
        execute: (_context: CallContext, input: { page: number; listed?: boolean }) => {
          calls.push(input);
          if (input.listed !== false) {
            return Promise.resolve({ ok: true, value: { items: [], counts, total: 129 } });
          }
          const rows = offSalePages[input.page - 1] ?? [];
          return Promise.resolve({
            ok: true,
            value: {
              items: rows.map((causes, index) => ({
                ...view(index),
                listed: false,
                offSaleCauses: causes,
              })),
              counts,
              total: 0,
              hasNext: input.page < offSalePages.length,
            },
          });
        },
      }) as unknown as OwnOffersList;

    it('counts the statuses and the suspended tags among published Offers that are off sale', async () => {
      const calls: unknown[] = [];
      const facade = new CatalogSellerAssistantFacadeImplementation(
        todayList(
          [[['tag-suspended'], ['product-paused'], ['tag-suspended', 'product-paused']]],
          calls,
        ),
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      expect(await facade.ownTodayOffers(CONTEXT)).toEqual({
        ok: true,
        value: {
          drafts: 5,
          inReview: 3,
          changesNeeded: 1,
          offSale: 3,
          badgePaused: 2,
          offSaleCapped: false,
        },
      });
      expect(calls).toHaveLength(2);
    });

    it('stops after 500 off-sale Offers and says the count is "or more"', async () => {
      const calls: unknown[] = [];
      const page = Array.from({ length: 100 }, () => ['tag-suspended']);
      const facade = new CatalogSellerAssistantFacadeImplementation(
        todayList([page, page, page, page, page, page], calls),
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      const result = await facade.ownTodayOffers(CONTEXT);
      expect(result.ok && result.value).toMatchObject({ badgePaused: 500, offSaleCapped: true });
      expect(calls).toHaveLength(6);
    });

    it('does not scan when no Offer is published, and passes a refusal on as a code', async () => {
      const calls: unknown[] = [];
      const none = {
        execute: (_c: CallContext, input: unknown) => {
          calls.push(input);
          return Promise.resolve({
            ok: true,
            value: { items: [], counts: { ...counts, published: 0 }, total: 9 },
          });
        },
      } as unknown as OwnOffersList;
      const facade = new CatalogSellerAssistantFacadeImplementation(
        none,
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      const result = await facade.ownTodayOffers(CONTEXT);
      expect(result.ok && result.value.offSale).toBe(0);
      expect(calls).toHaveLength(1);
      const refused = new CatalogSellerAssistantFacadeImplementation(
        {
          execute: () => Promise.resolve({ ok: false, error: { code: 'access.denied' } }),
        } as unknown as OwnOffersList,
        {} as OwnOfferRead,
        NO_SEARCH,
        [],
      );
      expect(await refused.ownTodayOffers(CONTEXT)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });
});
