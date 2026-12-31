import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { pageWindow, type ListPagingMode } from '../../../../platform/list-query';
import { readOwnSuggestionList } from '../lists/own-suggestion-list-input';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_OWN_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  MAX_OPEN_SUGGESTIONS_PER_SELLER,
  type SuggestionStatus,
} from '../../domain/attribute-value-suggestion';
import { isoOf, sellerOf, type ValidationFailure } from '../own-reads/own-reads.shared';
import type { AttributeDefinitionStore } from '../ports/attribute-definition.store';
import type { AttributeValueSuggestionStore } from '../ports/attribute-value-suggestion.store';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { OwnCatalogReader } from '../ports/own-catalog.reader';
import type { ProductRepository } from '../ports/product.repository';
import { draftNameOf } from './own-products-list.use-case';

export interface OwnAttributeSuggestionsListInput {
  readonly status?: unknown;
  readonly q?: unknown;
  readonly search?: unknown;
  /** Created at or after this ISO 8601 instant (inclusive). */
  readonly createdFrom?: unknown;
  /** Created before this ISO 8601 instant (exclusive). */
  readonly createdTo?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  readonly paging?: unknown;
  readonly afterId?: unknown;
  readonly limit?: unknown;
}

export interface OwnSuggestionItem {
  readonly id: string;
  readonly status: SuggestionStatus;
  /** The seller's own words, as stored. */
  readonly label: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** The reviewer's words to the seller, for a rejected suggestion; else null. */
  readonly rejectReason: string | null;
  readonly attribute: {
    readonly code: string;
    readonly names: Readonly<Record<string, string>>;
  } | null;
  /** The value added (approved) or chosen (mapped); else null. */
  readonly value: {
    readonly code: string;
    readonly labels: Readonly<Record<string, string>>;
  } | null;
  readonly product: {
    readonly id: string;
    /** Null when the product is no longer readable (never another seller's). */
    readonly productCode: string | null;
    /** The draft name in the Market's default locale, else null. */
    readonly name: string | null;
  };
}

export interface OwnAttributeSuggestionsListOutput {
  readonly items: readonly OwnSuggestionItem[];
  /** The `afterId` of the next page; null on the last page. */
  readonly nextAfterId: string | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: ListPagingMode;
  readonly hasNext: boolean;
  /** The suggestions the filters keep, over all pages; null in `prev-next` mode and on a cursor read. */
  readonly total: number | null;
  /** How many of the seller's suggestions wait for a decision, whatever the filter. */
  readonly openCount: number;
  readonly maxOpen: number;
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
}

export type OwnAttributeSuggestionsListFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' } | ValidationFailure;

export interface OwnAttributeSuggestionsListDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly suggestions: AttributeValueSuggestionStore;
  readonly attributeStore: AttributeDefinitionStore;
  readonly products: ProductRepository;
  readonly ownReader: OwnCatalogReader;
  readonly policy: CatalogMarketPolicy;
}

/**
 * `own-attribute-suggestions.list` (attributes plan, package A5 follow-up; the seller's "Value
 * suggestions" page): the seller's own value suggestions in every status, newest first,
 * keyset-paged, each with its field, its product and its outcome (the value added or matched, or
 * the reviewer's reason). Rule: the key `catalog.own-product.view` and the seller population; the
 * seller comes from the actor and the store filters by it, so another seller's suggestion is never
 * read. One read-only unit (ADR-0025). The admin's identity is never shown.
 */
export class OwnAttributeSuggestionsList extends UseCase<
  OwnAttributeSuggestionsListInput,
  OwnAttributeSuggestionsListOutput,
  OwnAttributeSuggestionsListFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-attribute-suggestions-list',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  readonly #logger = new Logger('OwnAttributeSuggestionsList');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAttributeSuggestionsListDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnAttributeSuggestionsListInput,
  ): Promise<Result<OwnAttributeSuggestionsListOutput, OwnAttributeSuggestionsListFailure>> {
    const result = await this.#list(context, input);
    this.#logger.log({
      msg: 'catalog.own-attribute-suggestions-list',
      code: result.ok ? 'listed' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #list(
    context: CallContext,
    input: OwnAttributeSuggestionsListInput,
  ): Promise<Result<OwnAttributeSuggestionsListOutput, OwnAttributeSuggestionsListFailure>> {
    const sellerId = sellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const query = readOwnSuggestionList(input ?? {}, (value) => {
      const parsed = typeof value === 'string' ? parseId<'AttributeValueSuggestion'>(value) : null;
      return parsed !== null && parsed.ok ? parsed.value : null;
    });
    if (!query.ok) return query;
    const { status, created, read: listRead } = query.value;
    const { market } = context;
    let locales: { default: string; supported: readonly string[] };
    try {
      const policyLocales = this.deps.policy.locales(market);
      locales = { default: policyLocales.default, supported: [...policyLocales.supported] };
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const read = await this.deps.unitOfWork.run(
      market,
      async () => {
        const { suggestions, attributeStore, products, ownReader } = this.deps;
        const q = listRead.q;
        let rows: Awaited<ReturnType<typeof suggestions.listOfSeller>>;
        let shown: typeof rows;
        let total: number | null = null;
        let pageNo = 1;
        let pageSize: number;
        let paging: 'pages' | 'prev-next' = 'prev-next';
        let hasNext: boolean;
        let sorted = true;
        if (listRead.mode === 'cursor') {
          // One extra row tells whether another page follows.
          rows = await suggestions.listOfSeller(market, sellerId, {
            status,
            afterId: listRead.afterId as Id<'AttributeValueSuggestion'> | null,
            limit: listRead.limit + 1,
          });
          shown = rows.slice(0, listRead.limit);
          pageSize = listRead.limit;
          hasNext = rows.length > shown.length;
        } else {
          const paged = listRead.paged;
          const window = pageWindow(paged);
          const filter = { status, text: q, createdFrom: created.from, createdTo: created.to };
          if (paged.paging === 'pages')
            total = await suggestions.countOfSeller(market, sellerId, filter);
          rows =
            total !== null && window.offset >= total
              ? []
              : await suggestions.pageOfSeller(market, sellerId, {
                  ...filter,
                  sort: paged.sort,
                  direction: paged.direction,
                  offset: window.offset,
                  limit: window.limit,
                });
          shown = rows.slice(0, paged.pageSize);
          pageNo = paged.page;
          pageSize = paged.pageSize;
          paging = paged.paging;
          hasNext =
            total !== null ? window.offset + paged.pageSize < total : rows.length > shown.length;
          // The current panel walks newest first by cursor (ids are UUID v7 from the same clock as
          // `createdAt`, so id order and time order agree); any other order has no cursor.
          sorted = paged.sort === 'created' && paged.direction === 'desc' && q === null;
        }
        const openCount = await suggestions.openCountOfSeller(market, sellerId);

        const definitions = new Map<
          string,
          Awaited<ReturnType<AttributeDefinitionStore['findById']>>
        >();
        for (const { state } of shown) {
          if (!definitions.has(state.definitionId)) {
            definitions.set(
              state.definitionId,
              await attributeStore.findById(market, state.definitionId),
            );
          }
        }
        const productIds = [...new Set(shown.map(({ state }) => state.productId))];
        const codes = new Map<string, string | null>();
        for (const productId of productIds) {
          const product = await products.findById(market, productId);
          // Only the seller's own product is named; anything else reads as gone.
          codes.set(
            productId,
            product !== null &&
              product.state.scope === 'SELLER' &&
              product.state.ownerSellerId === sellerId
              ? product.state.productCode
              : null,
          );
        }
        const ownIds = productIds.filter((id) => codes.get(id) !== null);
        const copies = ownIds.length === 0 ? [] : await ownReader.findWorkingCopies(market, ownIds);
        const names = new Map(
          copies.map((copy) => [
            copy.productId as string,
            draftNameOf(copy.content, locales.default),
          ]),
        );

        const items = shown.map(({ state }): OwnSuggestionItem => {
          const definition = definitions.get(state.definitionId) ?? null;
          const option =
            definition === null || state.optionCode === null
              ? undefined
              : definition.state.options.find((candidate) => candidate.code === state.optionCode);
          const productCode = codes.get(state.productId) ?? null;
          return {
            id: state.id,
            status: state.status,
            label: state.label,
            createdAt: state.createdAt.toString(),
            decidedAt: isoOf(state.decidedAt),
            rejectReason: state.status === 'rejected' ? state.rejectReason : null,
            attribute:
              definition === null
                ? null
                : { code: definition.state.code, names: definition.state.names },
            value:
              state.optionCode === null
                ? null
                : { code: state.optionCode, labels: option?.labels ?? {} },
            product: {
              id: state.productId,
              productCode,
              name: productCode === null ? null : (names.get(state.productId) ?? null),
            },
          };
        });
        return ok({
          items,
          nextAfterId: hasNext && sorted ? (shown[shown.length - 1]?.state.id ?? null) : null,
          openCount,
          page: pageNo,
          pageSize,
          paging,
          hasNext,
          total,
        });
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    return ok({ ...read.value, maxOpen: MAX_OPEN_SUGGESTIONS_PER_SELLER, locales });
  }
}
