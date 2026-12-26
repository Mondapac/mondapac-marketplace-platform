import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { purgeExpiredSignUpCounts, type SignUpCountDependencies } from '../sign-up-count-flow';

export interface PurgeExpiredSignUpCountsOutput {
  readonly signUpCounts: number;
}

/**
 * `engagement.purge-expired-sign-up-counts`: for one Market, deletes the daily counts of the guest
 * sign-up popup older than 13 months. Rule `system`: run by the daily job only.
 */
export class PurgeExpiredSignUpCounts extends UseCase<
  Record<string, never>,
  PurgeExpiredSignUpCountsOutput,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'engagement.purge-expired-sign-up-counts',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: Pick<SignUpCountDependencies, 'unitOfWork' | 'signUpCounts' | 'clock'>,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return purgeExpiredSignUpCounts(this.deps, context);
  }
}
