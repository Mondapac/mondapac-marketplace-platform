import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { LIST_EXPORT_MAX_ROWS } from '../../../platform/list-export';
import { heldKeys, listQueryInvalid, type PermissionProbe } from '../../../platform/list-query';
import { SELLERS_BUSINESS_DETAILS_VIEW } from '../contracts/permissions';
import { SellerMapPostcodeOpened } from '../domain/audit';
import type { AddressFormats } from './ports/seller-market-formats';
import { isMapPostcode } from './seller-map';
import type {
  SellerListLimit,
  SellerSuperListDependencies,
  SellerSuperListFailure,
  SellerSuperListInput,
} from './seller-super-list-flow';

export interface MapSellerListInput {
  /** The sellers the map's filters left, worked out by the caller. */
  readonly sellerIds: readonly Id<'Seller'>[];
  /** The postcode among those filters, as stored; null without one. */
  readonly postcode: string | null;
  /** The body of the Sellers list or of its export, for the tab `all`: checked here. */
  readonly list: SellerSuperListInput;
}

export interface MapSellerListDependencies extends SellerSuperListDependencies {
  /** Answers `ok` when the caller holds `sellers.business-details.view` (fails closed). */
  readonly detailsProbe: PermissionProbe;
  readonly addressFormats: AddressFormats;
  readonly audit: AuditWriter;
}

const DETAILS_KEY = SELLERS_BUSINESS_DETAILS_VIEW.key;

/**
 * The limit of one request. With a postcode the caller needs `sellers.business-details.view`, and the
 * read writes the audit row of an opened postcode: who, which postcode, how many names (ADR-0074
 * decision 7.3).
 */
export async function mapSellerLimit(
  deps: MapSellerListDependencies,
  context: CallContext,
  { sellerIds, postcode }: MapSellerListInput,
): Promise<Result<SellerListLimit, SellerSuperListFailure>> {
  // More ids than a list or a file shows rows: the filters must be narrower, the list is never cut.
  if (sellerIds.length > LIST_EXPORT_MAX_ROWS) return err({ code: 'search.too-broad' });
  if (postcode === null) return ok({ sellerIds: new Set(sellerIds), recordRead: null });
  if (!(await heldKeys(context, { [DETAILS_KEY]: deps.detailsProbe })).has(DETAILS_KEY)) {
    return err({ code: 'access.denied' });
  }
  const format = deps.addressFormats.formatOf(context.market);
  if (format === null) return err({ code: 'sellers.unavailable' });
  if (!isMapPostcode(postcode, format)) return listQueryInvalid('postcode', 'format');
  return ok({
    sellerIds: new Set(sellerIds),
    recordRead: (sellerCount) =>
      deps.audit.record(
        context,
        SellerMapPostcodeOpened.entry('seller-map', { after: { postcode, sellerCount } }),
      ),
  });
}
