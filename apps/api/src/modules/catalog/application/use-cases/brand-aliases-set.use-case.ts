import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandAliasesChangedAudit } from '../../domain/audit';
import type { BrandRefusal } from '../../domain/brand';
import {
  ALIAS_SAVE_TIMEOUT_MS,
  applyAliases,
  parseAliasList,
  planAliases,
  type AliasOutcome,
  type AliasRefusal,
} from '../brands/brand-alias-change';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  versionOf,
  viewOf,
  type BrandView,
} from '../brands/brand-views';
import type { BrandRepository } from '../ports/brand.repository';

export interface BrandAliasesSetInput {
  readonly brandId?: unknown;
  readonly version?: unknown;
  /** The whole list of other spellings the brand should have. */
  readonly aliases?: unknown;
}

export interface BrandAliasesSetOutput extends AliasOutcome {
  readonly brand: BrandView;
  /** The stored spellings after the change, A to Z. */
  readonly aliases: readonly string[];
}

export type BrandAliasesSetFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | AliasRefusal;

export interface BrandAliasesSetDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

/**
 * `brand.aliases-set` (brands v2 phase 2, the brand page's "Other spellings"): an admin sends the
 * whole list of other spellings and the version they saw. Spellings are compared apart from case
 * and spaces. A new spelling must not be the brand's own name, nor a spelling another brand holds
 * (as an alias of any brand, or as the name of one that is not archived): `brand.alias-taken`
 * names that brand. Adding is refused past {@link MAX_BRAND_ALIASES} (`brand.alias-limit`);
 * removing is always allowed. When the brand is active, published products of the request's Market
 * that have no brand and whose published text is one of the new spellings are linked to it (at
 * most {@link ALIAS_LINK_LIMIT} per save). A removed spelling unlinks nothing: such a product keeps
 * its brand until its next publish. The brand gets a new version. Rule: the key
 * `catalog.brand.edit` and the admin population.
 */
export class BrandAliasesSet extends UseCase<
  BrandAliasesSetInput,
  BrandAliasesSetOutput,
  BrandAliasesSetFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-aliases-set',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandAliasesSet');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandAliasesSetDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandAliasesSetInput,
  ): Promise<Result<BrandAliasesSetOutput, BrandAliasesSetFailure>> {
    const result = await this.#set(context, input);
    this.#logger.log({
      msg: 'catalog.brand-aliases-set',
      code: result.ok ? 'saved' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #set(
    context: CallContext,
    input: BrandAliasesSetInput,
  ): Promise<Result<BrandAliasesSetOutput, BrandAliasesSetFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['brandId', 'version', 'aliases']);
    if (!body.ok) return body;
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const wanted = parseAliasList(body.value['aliases']);
    if (!wanted.ok) return wanted;
    const { market } = context;
    const { brands } = this.deps;

    try {
      return await this.deps.unitOfWork.run<BrandAliasesSetOutput, BrandAliasesSetFailure>(
        market,
        async () => {
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          if (found.state.version !== version.value) {
            return err({ code: 'conflict.stale' } as const);
          }
          if (found.state.status === 'archived') return err({ code: 'brand.archived' } as const);
          const plan = await planAliases(brands, market, found.state, wanted.value);
          if (!plan.ok) return plan;
          if (plan.value.added.length === 0 && plan.value.removed.length === 0) {
            return ok({
              brand: viewOf(found.state),
              aliases: await brands.aliasesOf(market, id.value),
              added: 0,
              removed: 0,
              productsLinked: 0,
              moreToLink: false,
            });
          }
          const now = this.deps.clock.now();
          const next = found.besideChanged({ now });
          if (!next.ok) return err(next.error);
          const done = await applyAliases(brands, market, found.state, plan.value, now);
          if (!done.ok) return done;
          const { added, removed, productsLinked } = done.value;
          await brands.save(market, next.value);
          await this.deps.audit.record(
            context,
            BrandAliasesChangedAudit.entry(id.value, {
              after: { added, removed, productsLinked },
            }),
          );
          return ok({
            brand: viewOf(next.value.state),
            aliases: await brands.aliasesOf(market, id.value),
            ...done.value,
          });
        },
        { timeoutMs: ALIAS_SAVE_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
