import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SellerPlansMoved } from '../../domain/audit';
import {
  putSellerOnPlan,
  sellerProgram,
  snapshotOf,
  type ProgramPlans,
} from '../member-evaluation';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { SellerPlanRecord } from '../ports/memberships.repository';

/** Sellers read at a time. */
const PAGE = 100;

/**
 * `memberships.move-seller-plans` (membership plan v5.2 section 17, build PR 0.2): copies the plan an
 * admin put a seller on from `seller_plans` to the members of the seller program, as a way in of kind
 * `admin`. Rule `system`, run after the seed of the plans at worker start and hourly. It writes a
 * seller only when the two differ: at the first run, and after a release that knows only
 * `seller_plans` changed a row. A seller an admin changes at the same moment is left for the next
 * run. `seller_plans` stays what the entitlement answer reads until the contract step drops it.
 */
export class MoveSellerPlans extends UseCase<
  Record<string, never>,
  { readonly moved: number },
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.move-seller-plans',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('MoveSellerPlans');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<{ readonly moved: number }, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, memberships } = this.deps;
    const program = await unitOfWork.run<ProgramPlans | null, MembershipsFailure>(
      market,
      async () => ok(await sellerProgram(this.deps, market)),
      { readOnly: true },
    );
    if (!program.ok) return program;
    if (program.value === null) return ok({ moved: 0 });
    let moved = 0;
    let after = null as Id<'Seller'> | null;
    for (;;) {
      const from = after;
      const page = await unitOfWork.run<readonly SellerPlanRecord[], MembershipsFailure>(
        market,
        async () => ok(await memberships.sellerPlans(market, from, PAGE)),
        {
          readOnly: true,
        },
      );
      if (!page.ok) return page;
      let inPage = 0;
      for (const { sellerId } of page.value) {
        if (await this.move(context, program.value, sellerId)) inPage += 1;
      }
      if (inPage > 0) await this.record(context, program.value, inPage);
      moved += inPage;
      after = page.value.at(-1)?.sellerId ?? null;
      if (page.value.length < PAGE) break;
    }
    if (moved > 0) {
      this.#logger.log({
        msg: 'memberships.move-seller-plans',
        moved,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok({ moved });
  }

  private async move(
    { market }: CallContext,
    program: ProgramPlans,
    sellerId: Id<'Seller'>,
  ): Promise<boolean> {
    const result = await this.deps.unitOfWork.run<boolean, MembershipsFailure>(market, async () => {
      const now = this.deps.clock.now();
      const member = await snapshotOf(this.deps, market, program, sellerId, now);
      const row = await this.deps.memberships.sellerPlan(market, sellerId);
      if (row === null) return ok(false);
      const put = await putSellerOnPlan(this.deps, market, member, row);
      return put === 'conflict' ? err({ code: 'memberships.conflict' }) : ok(put === 'written');
    });
    return result.ok && result.value;
  }

  private async record(context: CallContext, { program }: ProgramPlans, sellers: number) {
    await this.deps.unitOfWork.run<null, MembershipsFailure>(context.market, async () => {
      await this.deps.audit.record(
        context,
        SellerPlansMoved.entry(program.id, { after: { sellers } }),
      );
      return ok(null);
    });
  }
}
