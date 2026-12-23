import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { AccessDeclaration, LiveAdminCheck } from '../../../platform/authz';
import type { PagePreviewStaffCheck } from '../application/ports/page-preview.repository';

/**
 * {@link PagePreviewStaffCheck} through the platform's {@link LiveAdminCheck}: the admin's session
 * is still live, the account an active admin of the Market, and it still holds the start's rule.
 * Any refusal or failure is false.
 */
export class LiveAdminPagePreviewStaffCheck implements PagePreviewStaffCheck {
  constructor(
    private readonly live: LiveAdminCheck,
    private readonly rule: AccessDeclaration,
  ) {}

  async stillHolds(
    request: CallContext,
    holder: { readonly accountId: Id<'Account'>; readonly sessionId: Id<'Session'> },
  ): Promise<boolean> {
    try {
      return await this.live.holds(request, holder, this.rule);
    } catch {
      return false;
    }
  }
}
