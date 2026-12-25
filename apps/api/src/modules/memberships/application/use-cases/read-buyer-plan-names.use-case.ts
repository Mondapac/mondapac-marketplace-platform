import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { BuyerPlanName } from '../../contracts/memberships.facade';
import type { MembershipsDependencies } from '../memberships-dependencies';
import { listProgramChoices } from '../page-programs-flow';

/**
 * `memberships.read-buyer-plan-names`: the buyers' plans that are not retired, by plan id, for a mail
 * about the points of each plan (marketing PR 6.2). Rule `system`. Null when the store cannot be read.
 */
export class ReadBuyerPlanNames extends UseCase<
  Record<string, never>,
  ReadonlyMap<string, BuyerPlanName> | null,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'memberships.read-buyer-plan-names',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MembershipsDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext) {
    const programs = await listProgramChoices(this.deps, context);
    if (programs === null) return ok(null);
    const plans = new Map<string, BuyerPlanName>();
    for (const program of programs) {
      if (program.audience !== 'buyer') continue;
      for (const { id, name, published } of program.plans) {
        // The members of a program that was switched off keep their plan.
        const known = published && (program.status === 'on' || (await this.#held(context, id)));
        plans.set(id, { name, known });
      }
    }
    return ok(plans);
  }

  async #held({ market }: CallContext, planId: string): Promise<boolean> {
    const { members, unitOfWork } = this.deps;
    const read = await unitOfWork.run(
      market,
      async () => ok((await members.onPlan(market, planId as Id<'MembershipPlan'>)).members > 0),
      { readOnly: true },
    );
    return read.ok && read.value;
  }
}
