import { memberCounts } from '../../roles/member-counts.ts';
import type { RoleCatalogue } from '../../roles/types.ts';
import { serverGet } from '../../server/server-fetch.ts';
import { TYPE_EDIT_PERMISSION } from './types.ts';

const ROLES_PERMISSION = 'identity.platform-role.view';
const TEAM_PERMISSION = 'identity.admin-account.view';

/**
 * How many active admins may approve a certificate type, counted from the team list and the role
 * catalogue. Null when this admin may not read them or a read failed: the page then says nothing
 * about other admins, rather than something wrong. A hint only; the API decides each approval.
 */
export async function typeEditorCount(permissionKeys: readonly string[]): Promise<number | null> {
  if (!permissionKeys.includes(ROLES_PERMISSION) || !permissionKeys.includes(TEAM_PERMISSION)) {
    return null;
  }
  const [roles, members] = await Promise.all([
    serverGet<RoleCatalogue>('identity/admin/roles'),
    memberCounts(),
  ]);
  if (roles.kind !== 'ok' || members === null) return null;
  return roles.body.items
    .filter(
      // The Platform Administrator holds every permission, whether or not the answer lists them.
      (role) => role.kind === 'system' || role.permissionKeys.includes(TYPE_EDIT_PERMISSION),
    )
    .reduce((total, role) => total + (members.get(role.roleId) ?? 0), 0);
}
