import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandAliasesChangedAudit } from '../../domain/audit';
import {
  BRAND_NAME_MAX,
  MAX_BRAND_ALIASES,
  brandNameKey,
  sameBrandSpelling,
  tidyBrandName,
  type BrandRefusal,
} from '../../domain/brand';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  invalid,
  versionOf,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import type { BrandRepository } from '../ports/brand.repository';
import { similarOf, SIMILAR_LIMIT, type SimilarBrand } from './brand-create.use-case';

/** The longest list one request may send (the saved list is at most {@link MAX_BRAND_ALIASES}). */
const MAX_LIST = 100;
/** The most products one save links through new spellings; the rest link on their next publish. */
export const ALIAS_LINK_LIMIT = 1000;
const TIMEOUT_MS = 30_000;

export interface BrandAliasesSetInput {
  readonly brandId?: unknown;
  readonly version?: unknown;
  /** The whole list of other spellings the brand should have. */
  readonly aliases?: unknown;
}

export interface BrandAliasesSetOutput {
  readonly brand: BrandView;
  /** The stored spellings after the change, A to Z. */
  readonly aliases: readonly string[];
  readonly added: number;
  readonly removed: number;
  /** Published products of the request's Market that the new spellings linked to the brand. */
  readonly productsLinked: number;
  /** True when more products may match than one save links; they link on their next publish. */
  readonly moreToLink: boolean;
}

export type BrandAliasesSetFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | { readonly code: 'brand.alias-limit'; readonly max: number }
  | {
      readonly code: 'brand.alias-taken';
      readonly alias: string;
      readonly brands: readonly SimilarBrand[];
    }
  | ValidationFailure;

export interface BrandAliasesSetDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

/** Reads the list: tidy text, 1 to 120 characters with a letter or digit, duplicates folded. */
function parseList(raw: unknown): Result<string[], ValidationFailure> {
  if (!Array.isArray(raw)) return invalid('aliases', raw === undefined ? 'required' : 'type');
  if (raw.length > MAX_LIST) return invalid('aliases', 'too-many');
  const list: string[] = [];
  for (const [index, item] of raw.entries()) {
    const path = `aliases.${index}`;
    if (typeof item !== 'string') return invalid(path, 'type');
    const alias = tidyBrandName(item);
    if (alias === '' || alias.length > BRAND_NAME_MAX) return invalid(path, 'length');
    if (/[\p{C}\p{Zl}\p{Zp}]/u.test(alias)) return invalid(path, 'chars');
    if (brandNameKey(alias) === '') return invalid(path, 'no-letters');
    if (list.some((other) => sameBrandSpelling(other, alias))) continue;
    list.push(alias);
  }
  return ok(list);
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
    const wanted = parseList(body.value['aliases']);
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
          const current = await brands.aliasesOf(market, id.value);
          const added = wanted.value.filter(
            (alias) => !current.some((stored) => sameBrandSpelling(stored, alias)),
          );
          const removed = current.filter(
            (stored) => !wanted.value.some((alias) => sameBrandSpelling(stored, alias)),
          );
          if (added.length === 0 && removed.length === 0) {
            return ok({
              brand: viewOf(found.state),
              aliases: current,
              added: 0,
              removed: 0,
              productsLinked: 0,
              moreToLink: false,
            });
          }
          if (
            added.length > 0 &&
            current.length - removed.length + added.length > MAX_BRAND_ALIASES
          ) {
            return err({ code: 'brand.alias-limit', max: MAX_BRAND_ALIASES } as const);
          }
          for (const alias of added) {
            if (sameBrandSpelling(alias, found.state.name)) {
              return invalid(`aliases.${wanted.value.indexOf(alias)}`, 'same-as-name');
            }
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
          const next = found.aliasesChanged({ now });
          if (!next.ok) return err(next.error);
          const removedCount = await brands.removeAliases(market, id.value, removed);
          const addedNow = await brands.addAliases(market, id.value, added, now);
          // Another save took one of the spellings between the check and the insert (the unique
          // index skipped it): nothing of this save is kept, and the admin saves again to see who.
          if (addedNow.length !== added.length) return err({ code: 'conflict.retry' } as const);
          const link =
            found.state.status === 'active'
              ? await brands.linkUnbranded(market, id.value, addedNow, ALIAS_LINK_LIMIT)
              : { linked: 0, more: false };
          await brands.save(market, next.value);
          await this.deps.audit.record(
            context,
            BrandAliasesChangedAudit.entry(id.value, {
              after: {
                added: addedNow.length,
                removed: removedCount,
                productsLinked: link.linked,
              },
            }),
          );
          return ok({
            brand: viewOf(next.value.state),
            aliases: await brands.aliasesOf(market, id.value),
            added: addedNow.length,
            removed: removedCount,
            productsLinked: link.linked,
            moreToLink: link.more,
          });
        },
        { timeoutMs: TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
