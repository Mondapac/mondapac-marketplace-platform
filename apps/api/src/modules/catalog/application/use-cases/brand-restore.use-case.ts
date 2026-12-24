import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandRestoredAudit } from '../../domain/audit';
import { brandNameKey, MAX_OPEN_PROPOSALS_PER_SELLER, type BrandRefusal } from '../../domain/brand';
import { publishProposalReopened } from '../brands/brand-proposal-decision';
import { takenSpelling, type SpellingTaken } from '../brands/brand-spellings';
import {
  adminAccountOf,
  brandIdOf,
  closedInput,
  versionOf,
  viewOf,
  type BrandView,
  type ValidationFailure,
} from '../brands/brand-views';
import type { BrandRepository } from '../ports/brand.repository';

export interface BrandRestoreInput {
  readonly brandId?: unknown;
  /** The version the admin saw. */
  readonly version?: unknown;
}

export interface BrandRestoreOutput {
  /** The brand as it stands now: `active`, or `draft` for a proposal that was never approved. */
  readonly brand: BrandView;
  /** Its other spellings that came back. */
  readonly spellingsBack: number;
  /**
   * What waits under Unlinked names of the request's Market for this brand's name and spellings:
   * published products, and the distinct names they typed.
   */
  readonly unlinked: { readonly products: number; readonly names: number };
}

export type BrandRestoreFailure =
  | BrandRefusal
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'brand.not-found' }
  | { readonly code: 'brand.proposal-limit'; readonly max: number }
  | SpellingTaken
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'conflict.retry' }
  | ValidationFailure;

export interface BrandRestoreDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brands: BrandRepository;
  readonly clock: Clock;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
}

/**
 * `brand.restore` (brands upgrade PR 2.3, design section 6): an admin brings back a brand that was
 * archived without a merge. An approved (or backfilled) brand is active again; a turned-down
 * proposal waits for a decision again, unless its seller already has
 * {@link MAX_OPEN_PROPOSALS_PER_SELLER} waiting (`brand.proposal-limit`). The archive reason is
 * cleared and the spellings the archive set aside come back. Refused when another brand took the
 * name or a spelling meanwhile (`brand.alias-taken`, with that brand), and for a merged brand
 * (`brand.restore-merged`: only the Undo of its merge brings it back). The products that lost the
 * brand do not come back by themselves: the answer counts those that wait under Unlinked names. A
 * reopened proposal publishes `catalog.brand-proposal-reopened.v1` (a panel notice, no mail). Rule:
 * the key `catalog.brand.edit` and the admin population.
 */
export class BrandRestore extends UseCase<
  BrandRestoreInput,
  BrandRestoreOutput,
  BrandRestoreFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-restore',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandRestore');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandRestoreDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandRestoreInput,
  ): Promise<Result<BrandRestoreOutput, BrandRestoreFailure>> {
    const result = await this.#restore(context, input);
    this.#logger.log({
      msg: 'catalog.brand-restore',
      code: result.ok ? 'restored' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #restore(
    context: CallContext,
    input: BrandRestoreInput,
  ): Promise<Result<BrandRestoreOutput, BrandRestoreFailure>> {
    if (adminAccountOf(context) === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['brandId', 'version']);
    if (!body.ok) return body;
    const id = brandIdOf(body.value['brandId'], 'brandId');
    if (!id.ok) return err({ code: 'brand.not-found' });
    const version = versionOf(body.value['version']);
    if (!version.ok) return version;
    const { market } = context;
    const { brands } = this.deps;
    try {
      return await this.deps.unitOfWork.run<BrandRestoreOutput, BrandRestoreFailure>(
        market,
        async () => {
          const found = await brands.findById(market, id.value);
          if (found === null) return err({ code: 'brand.not-found' } as const);
          if (found.state.version !== version.value) {
            return err({ code: 'conflict.stale' } as const);
          }
          const next = found.bringBack({ now: this.deps.clock.now() });
          if (!next.ok) return err(next.error);
          const { state } = next.value;
          if (
            state.status === 'draft' &&
            state.proposedBySellerId !== null &&
            (await brands.openProposalCount(market, state.proposedBySellerId)) >=
              MAX_OPEN_PROPOSALS_PER_SELLER
          ) {
            return err({
              code: 'brand.proposal-limit',
              max: MAX_OPEN_PROPOSALS_PER_SELLER,
            } as const);
          }
          const aside = await brands.asideAliasesOf(market, id.value);
          const taken = await takenSpelling(brands, market, state, aside);
          if (taken !== null) return err(taken);

          await brands.save(market, next.value);
          const back = await brands.takeAsideAliases(market, { from: id.value, to: id.value });
          // Another save took a spelling between the check and the insert: nothing is kept, and the
          // admin tries again to see which brand has it.
          if (back.taken > 0) return err({ code: 'conflict.retry' } as const);
          await publishProposalReopened(this.deps.outbox, context, state);
          await this.deps.audit.record(
            context,
            BrandRestoredAudit.entry(id.value, {
              before: { status: 'archived' },
              after: {
                status: state.status === 'draft' ? 'draft' : 'active',
                spellingsBack: back.moved,
              },
            }),
          );
          const unlinked = await brands.unlinkedByKeys(market, [
            ...new Set([state.nameKey, ...aside.map(brandNameKey)].filter((key) => key !== '')),
          ]);
          return ok({ brand: viewOf(state), spellingsBack: back.moved, unlinked });
        },
      );
    } catch (error) {
      if (error instanceof StaleAggregateError) return err({ code: 'conflict.stale' });
      throw error;
    }
  }
}
