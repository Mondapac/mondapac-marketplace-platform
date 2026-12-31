import type { Id } from '@mondapac/shared-kernel';
import type { AuditTargetNamer } from '../../../platform/audit/audit-target-names';
import type { IdentityFacade } from '../contracts/identity.facade';

/**
 * Names the accounts of Mondapac's own team in the admin's audit. `changeActors` answers an admin
 * with admin accounts only, so a buyer's account and an account of a seller's team stay unnamed.
 */
export function adminAuditNamer(identity: IdentityFacade): AuditTargetNamer {
  return {
    targetTypes: ['identity.account'],
    async namesOf(context, _targetType, ids) {
      const answer = await identity.changeActors(context, ids as Id<'Account'>[]);
      if (!answer.ok) return new Map();
      return new Map(
        answer.value.flatMap((account) =>
          account.kind !== 'member' || account.displayName === null
            ? []
            : [[account.accountId, account.displayName] as const],
        ),
      );
    },
  };
}
