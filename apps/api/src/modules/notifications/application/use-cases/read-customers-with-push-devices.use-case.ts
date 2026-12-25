import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';

import { customersWithDevices, type CampaignPushDependencies } from '../campaign-push-flow';

type Input = { readonly accountIds: readonly Id<'Account'>[] };

/** Those of these customers with a device turned on, for the audience of a campaign notification (rule `system`). */
export class ReadCustomersWithPushDevices extends UseCase<
  Input,
  ReadonlySet<Id<'Account'>>,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.read-customers-with-push-devices',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CampaignPushDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    return ok(await customersWithDevices(this.deps, context, input.accountIds));
  }
}
