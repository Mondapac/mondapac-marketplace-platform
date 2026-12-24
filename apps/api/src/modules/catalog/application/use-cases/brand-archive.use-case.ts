import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandArchivedAudit } from '../../domain/audit';
import { brandArchiveReasonOf, type BrandRefusal } from '../../domain/brand';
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
import { publishProposalDecided } from '../brands/brand-proposal-decision';
import type { BrandMergeStore } from '../ports/brand-merge.store';
import type { BrandRepository } from '../ports/brand.repository';

export interface BrandArchiveInput {
  readonly brandId?: unknown;
  /** The version the admin saw. */
  readonly version?: unknown;
  /**
   * Optional: why the brand is archived (a proposal turned down or a live brand retired). Trimmed,
   * at most 500 characters, no control character; empty is none. Stored on the brand for the
   * proposing seller's notice; never audited as text and never read by a decision.
   */
  readonly reason?: unknown;
  /**
   * What happens to the products of the request's Market that point at the brand (brands upgrade PR
   * 2.3): `unlink` leaves them without a brand. Required when there are any. Moving them to another
   * brand is not an archive: it is `brand.merge`, which records them for its Undo.
   */
  readonly products?: unknown;
}

export interface BrandArchiveOutput {
  readonly brand: BrandView;
  /** Products of the request's Market left without a brand by this unit (at most 20,000). */
  readonly productsUnlinked: number;
  /** Other spellings of the brand that are free for other brands now. */
  readonly spellingsFreed: number;
}

export type BrandArchiveFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'conflict.stale' }
  /** The brand has products in this Market and the request does not say what happens to them. */
  | {
      readonly code: 'brand.products-choice-required';
      readonly products: number;
      readonly sellers: number;
    }
  | ValidationFailure;

export interface BrandArchiveDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly merges: BrandMergeStore;
  readonly clock: Clock;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
}

const ARCHIVE_TIMEOUT_MS = 30_000;
/**
 * The most products one archive unlinks itself, so a very large brand cannot run into the timeout.
 * The rest are released by the job `catalog.release-archived-brand-products` within the hour.
 */
export const ARCHIVE_UNLINK_MAX = 20_000;

/**
 * `brand.archive` (catalog brand package; brands upgrade PR 2.3): an admin archives a draft or
 * active brand. Its public page stops answering at once and its slug stays its own. In one unit:
 * - the products of the request's Market that point at it are left without a brand
 *   (`products: "unlink"`), so the published ones show under Unlinked names; without that choice an
 *   archive of a brand with products is refused with their number;
 * - its other spellings are set aside, so another brand may take them; a Restore gives them back.
 * Brands are shared by every Market: the products of the other Markets are released by the job
 * `catalog.release-archived-brand-products`. This is also how a seller's proposal is turned down; an
 * optional reason is kept on the brand for the proposing seller's notice. Rule: the key
 * `catalog.brand.edit` and the admin population.
 */
export class BrandArchive extends UseCase<
  BrandArchiveInput,
  BrandArchiveOutput,
  BrandArchiveFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-archive',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandArchive');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandArchiveDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandArchiveInput,
  ): Promise<Result<BrandArchiveOutput, BrandArchiveFailure>> {
    const result = await this.#archive(context, input);
    this.#logger.log({
      msg: 'catalog.brand-archive',
      code: result.ok ? 'archived' : result.error.code,
      ...(result.ok ? { productsUnlinked: result.value.productsUnlinked } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #archive(
    context: CallContext,
    input: BrandArchiveInput,
  ): Promise<Result<BrandArchiveOutput, BrandArchiveFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['brandId', 'version', 'reason', 'products']);
    if (!body.ok) return body;
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const reason = brandArchiveReasonOf(body.value['reason']);
    if (!reason.ok) return invalid('reason', reason.error);
    const choice = body.value['products'];
    if (choice !== undefined && choice !== null && choice !== 'unlink') {
      return invalid('products', typeof choice === 'string' ? 'unknown' : 'type');
    }
    const { market } = context;
    const { brands } = this.deps;
    try {
      return await this.deps.unitOfWork.run<BrandArchiveOutput, BrandArchiveFailure>(
        market,
        async () => {
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          if (found.state.version !== version.value)
            return err({ code: 'conflict.stale' } as const);
          const next = found.archive({ now: this.deps.clock.now(), reason: reason.value });
          if (!next.ok) return err(next.error);
          if (choice !== 'unlink') {
            const stats = await this.deps.merges.productStats(market, [id.value]);
            const mine = stats.byBrand.get(id.value) ?? { products: 0, sellers: 0 };
            if (mine.products > 0) {
              return err({ code: 'brand.products-choice-required', ...mine } as const);
            }
          }
          await brands.save(market, next.value);
          const productsUnlinked = await brands.unlinkProducts(
            market,
            id.value,
            ARCHIVE_UNLINK_MAX,
          );
          const spellingsFreed = await brands.setAliasesAside(
            market,
            id.value,
            next.value.state.updatedAt,
          );
          // A seller's draft archived is a turned-down proposal (brands v2 phase 4).
          await publishProposalDecided(
            this.deps.outbox,
            context,
            found.state,
            next.value.state,
            'turned-down',
          );
          await this.deps.audit.record(
            context,
            BrandArchivedAudit.entry(found.state.id, {
              before: { status: found.state.status },
              after: {
                status: 'archived',
                reasonGiven: reason.value !== null,
                productsUnlinked,
                spellingsFreed,
              },
            }),
          );
          return ok({ brand: viewOf(next.value.state), productsUnlinked, spellingsFreed });
        },
        { timeoutMs: ARCHIVE_TIMEOUT_MS },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
