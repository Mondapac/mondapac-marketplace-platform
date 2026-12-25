import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_BUSINESS_DETAILS_VIEW, SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import { SellerMapPostcodeOpened } from '../../domain/audit';
import {
  compareOnMap,
  SELLER_MAP_PAGE_SIZE,
  type NamedSellerMapSeller,
  type OpenedSellerMapPostcode,
} from '../../domain/seller-map';
import type { SellersUnavailable } from '../draft/draft-support';
import type { AddressFormats, OnboardingAreas } from '../ports/seller-market-formats';
import type { SellerAccessStateSource } from '../ports/seller-account-directory';
import type { AreaNameSource } from '../ports/service-area-names.repository';
import type { SellerMapReader } from '../ports/seller-map.reader';
import { parseActivityFilter, readMapSellers, sellerMapFailed } from '../seller-map';
import type { SellerIdsRefused } from '../summaries/read-seller-summaries';
import { listAreasOf } from './list.use-case';

export interface OpenSellerMapPostcodeInput {
  /** As stored: capital letters and digits, no space. */
  readonly postcode: string;
  /** Lists only the sellers that carry this business activity; null: all. */
  readonly activityId: string | null;
  /** From 1. */
  readonly page: number;
}

export type OpenSellerMapPostcodeFailure = AccessDenied | SellerIdsRefused | SellersUnavailable;

export interface OpenSellerMapPostcodeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accessStates: SellerAccessStateSource;
  readonly sellerMap: SellerMapReader;
  readonly addressFormats: AddressFormats;
  readonly onboardingAreas: OnboardingAreas;
  readonly areaNames: AreaNameSource;
  readonly audit: AuditWriter;
}

/**
 * `openSellerMapPostcode` (seller map PR 2, ADR-0074 decision 7): the sellers of one postcode with
 * their names. A name beside a postcode can say where a sole trader lives, so the rule is `permissions
 * [sellers.seller.view, sellers.business-details.view]`, and `identity` checks its own key as in
 * `sellerMapSellers`.
 *
 * Each answer writes one audit row (`sellers.seller-map.postcode-opened`: who, which postcode, how many
 * names) in the unit that reads them, before anything is returned: when the row cannot be written, no
 * name leaves this use case. Never over HTTP itself; the postcode is never logged.
 */
export class OpenSellerMapPostcode extends UseCase<
  OpenSellerMapPostcodeInput,
  OpenedSellerMapPostcode,
  OpenSellerMapPostcodeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.open-seller-map-postcode',
    rule: {
      kind: 'permissions',
      allOf: [SELLERS_SELLER_VIEW.key, SELLERS_BUSINESS_DETAILS_VIEW.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OpenSellerMapPostcodeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OpenSellerMapPostcodeInput,
  ): Promise<Result<OpenedSellerMapPostcode, OpenSellerMapPostcodeFailure>> {
    const { market } = context;
    const { postcode, page } = input;
    const activityId = parseActivityFilter(input.activityId);
    const format = this.deps.addressFormats.formatOf(market);
    if (format === null) return err({ code: 'sellers.unavailable' });
    const fields = [
      ...(typeof postcode === 'string' &&
      /^[A-Z0-9]{1,10}$/u.test(postcode) &&
      new RegExp(format.postcodePattern, 'u').test(postcode)
        ? []
        : [{ path: 'postcode', code: 'format' }]),
      ...(activityId === undefined ? [{ path: 'activityId', code: 'format' }] : []),
      ...(Number.isInteger(page) && page >= 1 && page <= 1000
        ? []
        : [{ path: 'page', code: 'range' }]),
    ];
    if (fields.length > 0 || activityId === undefined) {
      return err({ code: 'validation.failed', fields });
    }
    const { unitOfWork, accessStates, sellerMap, areaNames, audit } = this.deps;
    try {
      const access = await accessStates.statesNotRejected(context);
      const areas = await listAreasOf(this.deps, context, await areaNames.edited(market));
      const opened = await unitOfWork.run<OpenedSellerMapPostcode, never>(market, async () => {
        const sellers = await readMapSellers(sellerMap, context, access, activityId, { postcode });
        const shown = sellers.filter(({ inActivity }) => inActivity);
        const names = await sellerMap.names(
          market,
          shown.map(({ sellerId }) => sellerId),
        );
        const rows = shown
          .map((seller): NamedSellerMapSeller => {
            const known = names.get(seller.sellerId);
            return {
              ...seller,
              storeName: known?.storeName ?? null,
              mainActivityId: known?.mainActivityId ?? null,
            };
          })
          .sort(compareOnMap)
          .slice((page - 1) * SELLER_MAP_PAGE_SIZE, page * SELLER_MAP_PAGE_SIZE);
        await audit.record(
          context,
          SellerMapPostcodeOpened.entry('seller-map', {
            after: { postcode, sellerCount: rows.length },
          }),
        );
        return ok({ sellers, rows, areas });
      });
      return opened.ok ? opened : err({ code: 'sellers.unavailable' });
    } catch (error) {
      return sellerMapFailed(context, OpenSellerMapPostcode.access.name, error);
    }
  }
}
