import type { CallContext } from '@mondapac/shared-kernel';
import type { AccessDeclaration, LiveAdminCheck } from '../../../platform/authz';
import type { PreviewHolder, PreviewStaffCheck } from '../application/ports/preview-staff-check';

/**
 * {@link PreviewStaffCheck} through the platform's {@link LiveAdminCheck}: the admin's session is
 * still live, the account an active admin of the Market, and it still holds the preview's rule
 * (the start's declaration). Any refusal or failure is false.
 */
export class LiveAdminPreviewStaffCheck implements PreviewStaffCheck {
  constructor(
    private readonly live: LiveAdminCheck,
    private readonly rule: AccessDeclaration,
  ) {}

  async stillHolds(request: CallContext, holder: PreviewHolder): Promise<boolean> {
    try {
      return await this.live.holds(request, holder, this.rule);
    } catch {
      return false;
    }
  }
}
