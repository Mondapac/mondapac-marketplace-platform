import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { evaluateMember, programsOf } from '../member-evaluation';
import type { MembershipsDependencies } from '../memberships-dependencies';
import type { MembershipsFailure } from '../memberships-failure';
import type { ProgramRecord } from '../ports/plan-builder.repository';

/**
 * `memberships.evaluate-buyer`: evaluates a buyer in every program for buyers and writes what
 * changed; for the counting of an order or a refund, a purchased pass and an admin's grant. Safe to
 * run twice and concurrently. Rule `system`.
 */
export class EvaluateBuyer extends UseCase<
  { readonly accountId: Id<'Account'> },
  { readonly programs: number },
  MembershipsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.evaluate-buyer',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { accountId }: { readonly accountId: Id<'Account'> },
  ): Promise<Result<{ readonly programs: number }, MembershipsFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const programs = await this.deps.unitOfWork.run<readonly ProgramRecord[], MembershipsFailure>(
      market,
      async () => ok((await programsOf(this.deps, market, 'buyer')).map(({ program }) => program)),
      { readOnly: true },
    );
    if (!programs.ok) return programs;
    for (const { id } of programs.value) {
      const evaluated = await evaluateMember(this.deps, market, {
        programId: id,
        memberId: accountId,
      });
      if (!evaluated.ok) return evaluated;
    }
    return ok({ programs: programs.value.length });
  }
}
