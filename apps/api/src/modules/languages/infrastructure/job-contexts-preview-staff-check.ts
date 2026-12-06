import type { CallContext } from '@mondapac/shared-kernel';
import type {
  AccessDeclaration,
  AuthorisationCheck,
  JobCallContexts,
} from '../../../platform/authz';
import type { PreviewHolder, PreviewStaffCheck } from '../application/ports/preview-staff-check';

/**
 * {@link PreviewStaffCheck} through the platform: `JobCallContexts.asLiveAdmin` asks identity whether
 * the admin's session is still live and the account an active admin of the Market, then the
 * authorisation check asks whether that admin still holds the preview's rule. Both read committed
 * state on every call. Any refusal or failure is false.
 */
export class JobContextsPreviewStaffCheck implements PreviewStaffCheck {
  constructor(
    private readonly contexts: JobCallContexts,
    private readonly authorisation: AuthorisationCheck,
    private readonly rule: AccessDeclaration,
  ) {}

  async stillHolds(request: CallContext, holder: PreviewHolder): Promise<boolean> {
    try {
      const admin = await this.contexts.asLiveAdmin(request, holder);
      if (admin === null) return false;
      const decision = await this.authorisation.check(admin, this.rule);
      return decision.allowed;
    } catch {
      return false;
    }
  }
}
