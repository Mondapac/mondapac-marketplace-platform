import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { IdentityFacade } from '../../identity';
import type { SecondAdmins } from '../application/ports/second-admins';

/** {@link SecondAdmins} over identity, which logs a read that failed. */
export class FacadeSecondAdmins implements SecondAdmins {
  constructor(private readonly identity: Pick<IdentityFacade, 'settledPlatformAdmins'>) {}

  async settled(context: CallContext): Promise<readonly Id<'Account'>[] | null> {
    try {
      const answer = await this.identity.settledPlatformAdmins(context);
      return answer.ok ? answer.value : null;
    } catch {
      return null;
    }
  }
}
