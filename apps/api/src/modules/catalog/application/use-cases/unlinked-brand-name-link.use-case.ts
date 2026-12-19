import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandAliasesChangedAudit } from '../../domain/audit';
import { MAX_BRAND_ALIASES, sameBrandSpelling, type BrandRefusal } from '../../domain/brand';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  invalid,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import { nameKeyOf } from '../brands/unlinked-names';
import type { BrandRepository } from '../ports/brand.repository';
import type { UnlinkedBrandNamesStore } from '../ports/unlinked-brand-names.store';
import { similarOf, SIMILAR_LIMIT, type SimilarBrand } from './brand-create.use-case';

/** The most spellings of one name the link reads; more cannot become aliases anyway. */
const SPELLINGS_READ = 100;
const TIMEOUT_MS = 30_000;

export interface UnlinkedBrandNameLinkInput {
  /** The name key of the Unlinked names row. */
  readonly nameKey?: unknown;
  /** The active brand the name is. */
  readonly brandId?: unknown;
}

export interface UnlinkedBrandNameLinkOutput {
  readonly brand: BrandView;
  /** The spellings that became aliases of the brand (those that are not its name already). */
  readonly aliasesAdded: readonly string[];
  /** Published products of the request's Market linked to the brand. */
  readonly productsLinked: number;
}

export type UnlinkedBrandNameLinkFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.not-active' }
  | { readonly code: 'brand-name.not-found' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | { readonly code: 'brand.alias-limit'; readonly max: number }
  | {
      readonly code: 'brand.alias-taken';
      readonly alias: string;
      readonly brands: readonly SimilarBrand[];
    }
  | ValidationFailure;

export interface UnlinkedBrandNameLinkDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly unlinkedNames: UnlinkedBrandNamesStore;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

/**
 * `brand.unlinked-name-link` (brands v2 phase 3, "Link to" on the Unlinked names page, also the
 * step after "Create brand…"): every spelling of the name key that is not the brand's name or an
 * alias of it already becomes an alias of the ACTIVE brand, so the next publish of any product
 * with such a text finds the brand, and the products of the request's Market that have a
 * published revision, the key and no brand are linked to it now. A spelling another brand holds is
 * `brand.alias-taken` (that brand is named); past {@link MAX_BRAND_ALIASES} aliases is
 * `brand.alias-limit`; a key with no unlinked product left is `brand-name.not-found`. A set-aside
 * (ignored) row of the key is removed. The brand gets a new version when aliases were added; the
 * audit keeps counts, as the alias editor's does. Rule: the key `catalog.brand.edit` and the
 * admin population.
 */
export class UnlinkedBrandNameLink extends UseCase<
  UnlinkedBrandNameLinkInput,
  UnlinkedBrandNameLinkOutput,
  UnlinkedBrandNameLinkFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.unlinked-brand-name-link',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('UnlinkedBrandNameLink');

  constructor(
    gate: UseCaseGate,
    private readonly deps: UnlinkedBrandNameLinkDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: UnlinkedBrandNameLinkInput,
  ): Promise<Result<UnlinkedBrandNameLinkOutput, UnlinkedBrandNameLinkFailure>> {
    const result = await this.#link(context, input);
    this.#logger.log({
      msg: 'catalog.unlinked-brand-name-link',
      code: result.ok ? 'linked' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #link(
    context: CallContext,
    input: UnlinkedBrandNameLinkInput,
  ): Promise<Result<UnlinkedBrandNameLinkOutput, UnlinkedBrandNameLinkFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['nameKey', 'brandId']);
    if (!body.ok) return body;
    const nameKey = nameKeyOf(body.value['nameKey']);
    if (nameKey === null) return invalid('nameKey', 'format');
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const { market } = context;
    const { brands, unlinkedNames } = this.deps;

    try {
      return await this.deps.unitOfWork.run<
        UnlinkedBrandNameLinkOutput,
        UnlinkedBrandNameLinkFailure
      >(
        market,
        async () => {
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          if (found.state.status !== 'active') return err({ code: 'brand.not-active' } as const);
          const spellings = await unlinkedNames.spellingsOf(market, nameKey, SPELLINGS_READ);
          if (spellings.length === 0) return err({ code: 'brand-name.not-found' } as const);
          const current = await brands.aliasesOf(market, id.value);
          const needed = spellings.filter(
            (spelling) =>
              !sameBrandSpelling(spelling, found.state.name) &&
              !current.some((stored) => sameBrandSpelling(stored, spelling)),
          );
          // Two spellings that differ only in case need one alias (the index is on lower case).
          const added = needed.filter(
            (spelling, index) =>
              needed.findIndex((other) => sameBrandSpelling(other, spelling)) === index,
          );
          if (current.length + added.length > MAX_BRAND_ALIASES) {
            return err({ code: 'brand.alias-limit', max: MAX_BRAND_ALIASES } as const);
          }
          for (const alias of added) {
            const holders = await brands.spellingHolders(market, alias, id.value, SIMILAR_LIMIT);
            if (holders.length > 0) {
              return err({
                code: 'brand.alias-taken',
                alias,
                brands: holders.map(similarOf),
              } as const);
            }
          }
          const now = this.deps.clock.now();
          let brand = found;
          if (added.length > 0) {
            const next = found.aliasesChanged({ now });
            if (!next.ok) return err(next.error);
            const addedNow = await brands.addAliases(market, id.value, added, now);
            // Another save took one of the spellings between the check and the insert.
            if (addedNow.length !== added.length) return err({ code: 'conflict.retry' } as const);
            await brands.save(market, next.value);
            brand = next.value;
          }
          const productsLinked = await unlinkedNames.linkByKey(market, id.value, nameKey);
          await unlinkedNames.unignore(market, [nameKey]);
          await this.deps.audit.record(
            context,
            BrandAliasesChangedAudit.entry(id.value, {
              after: { added: added.length, removed: 0, productsLinked },
            }),
          );
          return ok({ brand: viewOf(brand.state), aliasesAdded: added, productsLinked });
        },
        { timeoutMs: TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
