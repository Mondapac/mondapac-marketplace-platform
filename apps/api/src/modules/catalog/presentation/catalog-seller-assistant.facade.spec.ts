import type { CallContext } from '@mondapac/shared-kernel';
import type { OwnOfferRead } from '../application/use-cases/own-offer-read.use-case';
import type { OwnOffersList } from '../application/use-cases/own-offers-list.use-case';
import {
  CatalogSellerAssistantFacadeImplementation,
  SELLER_ASSISTANT_OFFER_ROWS,
} from './catalog-seller-assistant.facade';

const CONTEXT = { correlationId: 'seller-assistant-facade' } as unknown as CallContext;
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
    const facade = new CatalogSellerAssistantFacadeImplementation(list, {} as OwnOfferRead);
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
    const facade = new CatalogSellerAssistantFacadeImplementation({} as OwnOffersList, read);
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
    const facade = new CatalogSellerAssistantFacadeImplementation({} as OwnOffersList, read);
    expect(await facade.ownOffer(CONTEXT, OFFER)).toEqual({ ok: false, error: { code: to } });
  });
});
