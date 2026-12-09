import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OwnOfferRead } from '../application/use-cases/own-offer-read.use-case';
import type {
  OwnOffersList,
  OwnOffersPageOutput,
} from '../application/use-cases/own-offers-list.use-case';
import { readImportFile, type ImportFileParser } from '../domain/platform-import/import-file';
import { IMPORT_LIMITS } from '../domain/platform-import/limits';
import type { OwnPlatformProductSearch } from '../application/use-cases/own-platform-product-search.use-case';
import type {
  CatalogSellerAssistantFacade,
  SellerAssistantBarcodeMatch,
  SellerAssistantMatchFailure,
  SellerAssistantNameMatch,
  SellerAssistantProduct,
  SellerAssistantSkuMatch,
  SellerAssistantTable,
  SellerAssistantTableFailure,
  SellerAssistantOffer,
  SellerAssistantOfferFailure,
  SellerAssistantOfferRow,
  SellerAssistantOffers,
  SellerAssistantOfferSelection,
  SellerAssistantTodayOffers,
} from '../contracts/catalog-seller-assistant.facade';
import {
  SELLER_ASSISTANT_SELECT_MAX,
  SELLER_ASSISTANT_TODAY_SCAN_MAX,
} from '../contracts/catalog-seller-assistant.facade';

/** The Offers list page a selection reads at a time (its largest page size). */
const SELECT_PAGE_SIZE = 100;

/** At most this many rows reach the model from one list call. */
export const SELLER_ASSISTANT_OFFER_ROWS = 10;
/** A price list file may be 5 MiB (design section 12), half of what the catalog import takes. */
export const SELLER_ASSISTANT_FILE_BYTES = 5 * 1024 * 1024;
/** Barcodes and names one matching call may carry. */
export const SELLER_ASSISTANT_MATCH_BARCODES = 200;
export const SELLER_ASSISTANT_MATCH_NAMES = 100;
export const SELLER_ASSISTANT_MATCH_SKUS = 100;
/** Candidates kept for one name. */
export const SELLER_ASSISTANT_NAME_CANDIDATES = 3;

/** The fields both use cases answer and the assistant reads. */
type OwnOfferView = Pick<
  OwnOffersPageOutput['items'][number],
  'offerId' | 'product' | 'sellerSku' | 'status' | 'listed' | 'offSaleCauses'
>;

const rowOf = (view: OwnOfferView): SellerAssistantOfferRow => ({
  offerId: view.offerId,
  productName: view.product.name,
  sellerSku: view.sellerSku,
  status: view.status,
  listed: view.listed,
  offSaleCauses: view.offSaleCauses,
});

const productOf = (row: {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly brandName: string | null;
  readonly categoryName: string | null;
  readonly alreadySelling: boolean;
}): SellerAssistantProduct => ({
  productId: row.productId,
  productCode: row.productCode,
  name: row.name,
  brandName: row.brandName,
  categoryName: row.categoryName,
  alreadySelling: row.alreadySelling,
});

const matchFailureOf = (code: string): SellerAssistantMatchFailure =>
  code === 'access.denied' ||
  code === 'access.unauthenticated' ||
  code === 'access.seller-not-approved'
    ? { code: 'access.denied' }
    : { code: 'catalog.unavailable' };

const failureOf = (code: string): SellerAssistantOfferFailure =>
  code === 'access.denied' ||
  code === 'access.unauthenticated' ||
  code === 'access.seller-not-approved'
    ? { code: 'access.denied' }
    : code === 'offer.not-found' || code === 'validation.failed'
      ? { code: 'offer.not-found' }
      : { code: 'catalog.unavailable' };

/**
 * Passes the caller's `CallContext` unchanged to the seller panel's own Offer reads, so the gate,
 * the permission and the seller's ownership checks run as for the panel. Only codes and names
 * leave: the use cases' answers carry no price, cost or stock, and the reviewer's note, the
 * proposed fields and the description are dropped here.
 */
export class CatalogSellerAssistantFacadeImplementation implements CatalogSellerAssistantFacade {
  constructor(
    private readonly list: OwnOffersList,
    private readonly read: OwnOfferRead,
    private readonly search: Pick<OwnPlatformProductSearch, 'execute'>,
    private readonly parsers: readonly ImportFileParser[],
  ) {}

  async readTable(
    bytes: Uint8Array,
    maxRows: number,
  ): Promise<Result<SellerAssistantTable, SellerAssistantTableFailure>> {
    const limits = {
      ...IMPORT_LIMITS,
      fileBytes: SELLER_ASSISTANT_FILE_BYTES,
      rows: maxRows,
    } as unknown as typeof IMPORT_LIMITS; // the limits type pins rows at 5000; this read lowers it
    const table = await readImportFile(bytes, limits, this.parsers);
    if (!table.ok) return { ok: false, error: { code: table.error.code } };
    return {
      ok: true,
      value: {
        header: table.value.header,
        rows: table.value.rows.map((row) => ({ line: row.rowNumber, cells: row.cells })),
      },
    };
  }

  async matchProducts(
    context: CallContext,
    query: { readonly barcodes: readonly string[]; readonly names: readonly string[] },
  ): Promise<
    Result<
      {
        readonly barcodes: readonly SellerAssistantBarcodeMatch[];
        readonly names: readonly SellerAssistantNameMatch[];
      },
      SellerAssistantMatchFailure
    >
  > {
    if (
      query.barcodes.length > SELLER_ASSISTANT_MATCH_BARCODES ||
      query.names.length > SELLER_ASSISTANT_MATCH_NAMES
    ) {
      return { ok: false, error: { code: 'catalog.unavailable' } };
    }
    const barcodes: SellerAssistantBarcodeMatch[] = [];
    if (query.barcodes.length > 0) {
      const found = await this.search.execute(context, { barcodes: [...query.barcodes] });
      if (!found.ok) return { ok: false, error: matchFailureOf(found.error.code) };
      for (const line of found.value.barcodeResults) {
        barcodes.push({
          input: line.input,
          status: line.status,
          product: line.product === null ? null : productOf(line.product),
        });
      }
    }
    const names: SellerAssistantNameMatch[] = [];
    for (const input of query.names) {
      const found = await this.search.execute(context, { q: input });
      if (!found.ok) return { ok: false, error: matchFailureOf(found.error.code) };
      names.push({
        input,
        candidates: found.value.items.slice(0, SELLER_ASSISTANT_NAME_CANDIDATES).map(productOf),
        total: found.value.total,
        notice: found.value.notice,
      });
    }
    return { ok: true, value: { barcodes, names } };
  }

  async matchOwnSkus(
    context: CallContext,
    skus: readonly string[],
  ): Promise<Result<readonly SellerAssistantSkuMatch[], SellerAssistantMatchFailure>> {
    if (skus.length > SELLER_ASSISTANT_MATCH_SKUS) {
      return { ok: false, error: { code: 'catalog.unavailable' } };
    }
    const matches: SellerAssistantSkuMatch[] = [];
    for (const sku of skus) {
      const result = await this.list.execute(context, { page: 1, pageSize: 25, q: sku });
      if (!result.ok) return { ok: false, error: matchFailureOf(result.error.code) };
      const page = result.value as OwnOffersPageOutput;
      const exact = page.items.filter((item) => item.sellerSku.toLowerCase() === sku.toLowerCase());
      const only = exact.length === 1 ? exact[0] : undefined;
      if (only !== undefined) {
        matches.push({ sku, offerId: only.offerId, productName: only.product.name });
      }
    }
    return { ok: true, value: matches };
  }

  async ownOffers(
    context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
  ): Promise<Result<SellerAssistantOffers, SellerAssistantOfferFailure>> {
    const result = await this.list.execute(context, {
      page: 1,
      pageSize: 25,
      ...(query.text === null ? {} : { q: query.text }),
      ...(query.status === null ? {} : { status: query.status }),
    });
    if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
    // Any list key selects the list mode, which always answers a page.
    const page = result.value as OwnOffersPageOutput;
    return {
      ok: true,
      value: {
        items: page.items.slice(0, SELLER_ASSISTANT_OFFER_ROWS).map(rowOf),
        counts: { ...page.counts },
      },
    };
  }

  async ownTodayOffers(
    context: CallContext,
  ): Promise<Result<SellerAssistantTodayOffers, SellerAssistantOfferFailure>> {
    const first = await this.list.execute(context, { page: 1, pageSize: 25, paging: 'pages' });
    if (!first.ok) return { ok: false, error: failureOf(first.error.code) };
    const { counts } = first.value as OwnOffersPageOutput;
    let offSale = 0;
    let badgePaused = 0;
    let offSaleCapped = false;
    // Published Offers that are not on sale: only these can carry a suspended tag.
    for (let page = 1; counts.published > 0; page += 1) {
      const result = await this.list.execute(context, {
        page,
        pageSize: SELECT_PAGE_SIZE,
        paging: 'pages',
        status: 'published',
        listed: false,
        sort: 'created',
        direction: 'desc',
      });
      if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
      const read = result.value as OwnOffersPageOutput;
      for (const item of read.items) {
        offSale += 1;
        if (item.offSaleCauses.includes('tag-suspended')) badgePaused += 1;
      }
      if (!read.hasNext || read.items.length === 0) break;
      if (page * SELECT_PAGE_SIZE >= SELLER_ASSISTANT_TODAY_SCAN_MAX) {
        offSaleCapped = true;
        break;
      }
    }
    return {
      ok: true,
      value: {
        drafts: counts.draft,
        inReview: counts.pendingFirstPublish,
        changesNeeded: counts.changesNeeded,
        offSale,
        badgePaused,
        offSaleCapped,
      },
    };
  }

  async selectOwnOffers(
    context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
    max: number,
  ): Promise<Result<SellerAssistantOfferSelection, SellerAssistantOfferFailure>> {
    const limit = Math.max(0, Math.min(Math.floor(max), SELLER_ASSISTANT_SELECT_MAX));
    const offerIds: string[] = [];
    let total: number;
    for (let page = 1; ; page += 1) {
      const result = await this.list.execute(context, {
        page,
        pageSize: SELECT_PAGE_SIZE,
        paging: 'pages',
        sort: 'created',
        direction: 'desc',
        ...(query.text === null ? {} : { q: query.text }),
        ...(query.status === null ? {} : { status: query.status }),
      });
      if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
      const read = result.value as OwnOffersPageOutput;
      total = read.total ?? 0;
      for (const item of read.items) {
        if (offerIds.length >= limit) break;
        offerIds.push(item.offerId);
      }
      if (offerIds.length >= limit || !read.hasNext || read.items.length === 0) break;
    }
    return { ok: true, value: { offerIds, total } };
  }

  async ownOffer(
    context: CallContext,
    offerId: string,
  ): Promise<Result<SellerAssistantOffer, SellerAssistantOfferFailure>> {
    const result = await this.read.execute(context, { offerId });
    if (!result.ok) return { ok: false, error: failureOf(result.error.code) };
    const view = result.value;
    const held = view.pendingChange ?? null;
    return {
      ok: true,
      value: {
        ...rowOf(view),
        heldChange: held === null ? null : { status: held.status, reasons: [...held.reasons] },
        takeDownReason: view.takeDown?.reasonCode ?? null,
      },
    };
  }
}
