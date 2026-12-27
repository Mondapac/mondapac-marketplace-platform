import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { SettledAdmins } from '../application/ports/settled-admins';

/** {@link SettledAdmins} on the identity facade, which logs a read that failed. */
export class FacadeSettledAdmins implements SettledAdmins {
  constructor(
    private readonly identity: Pick<
      IdentityFacade,
      'settledPlatformAdmins' | 'adminAccountSettled'
    >,
  ) {}

  async approvers(context: CallContext) {
    const answer = await this.identity.settledPlatformAdmins(context).catch(() => null);
    return answer?.ok ? answer.value : null;
  }

  async isRequesterSettled(context: CallContext, accountId: Id<'Account'>) {
    const answer = await this.identity.adminAccountSettled(context, accountId).catch(() => null);
    return answer?.ok ? answer.value : null;
  }
}
