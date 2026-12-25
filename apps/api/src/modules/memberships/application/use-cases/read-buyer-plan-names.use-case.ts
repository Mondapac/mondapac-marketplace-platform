import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { MembershipsDependencies } from '../memberships-dependencies';
import { listProgramChoices } from '../page-programs-flow';

/**
 * `memberships.read-buyer-plan-names`: the names of the buyers' plans that are not retired, by plan id,
 * for a mail about the points of each plan (marketing PR 6.2). Rule `system`. Null when the store
 * cannot be read.
 */
export class ReadBuyerPlanNames extends UseCase<
  Record<string, never>,
  ReadonlyMap<string, string> | null,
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
    return ok(
      programs &&
        new Map(
          programs
            .filter(({ audience }) => audience === 'buyer')
            .flatMap(({ plans }) => plans.map(({ id, name }): [string, string] => [id, name])),
        ),
    );
  }
}
