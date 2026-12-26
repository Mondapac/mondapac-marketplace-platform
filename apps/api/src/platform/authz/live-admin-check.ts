import type { CallContext } from '@mondapac/shared-kernel';
import type { AccessDeclaration } from './access-rule';
import type { AuthorisationCheck } from './authorisation-check';
import type { JobCallContexts, JobIdentity } from './job-identity';

/**
 * "May the admin who started this still see it?" for something an admin started while signed in
 * and that an anonymous request later rides on (a staff preview of a Draft language, ADR-0057
 * decision 10). True only while the admin's session is live and the account an active admin of the
 * request's Market ({@link JobCallContexts.asLiveAdmin}) and the admin still holds the declaration's
 * rule ({@link AuthorisationCheck}). Reads committed state on every call; any failure is false.
 * A signed-in request is always false: ask {@link AuthorisationCheck} about its own admin.
 */
export interface LiveAdminCheck {
  holds(request: CallContext, admin: JobIdentity, declaration: AccessDeclaration): Promise<boolean>;
}

/** Nest token of the {@link LiveAdminCheck}; the global `AuthzModule` provides and exports it. */
export const LIVE_ADMIN_CHECK = Symbol('LIVE_ADMIN_CHECK');

/** {@link LiveAdminCheck} from identity's two ports. */
export class IdentityLiveAdminCheck implements LiveAdminCheck {
  constructor(
    private readonly contexts: JobCallContexts,
    private readonly authorisation: AuthorisationCheck,
  ) {}

  async holds(
    request: CallContext,
    admin: JobIdentity,
    declaration: AccessDeclaration,
  ): Promise<boolean> {
    try {
      const context = await this.contexts.asLiveAdmin(request, admin);
      if (context === null) return false;
      return (await this.authorisation.check(context, declaration)).allowed;
    } catch {
      return false;
    }
  }
}
