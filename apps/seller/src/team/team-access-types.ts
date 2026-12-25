/** `GET identity/seller/team-access-update` (TeamAccessUpdateView). Only the store owner may read it. */
export const TEAM_ACCESS_PERMISSION = 'identity.seller-role.edit';
export const TEAM_ACCESS_PATH = 'identity/seller/team-access-update';

export interface PendingRoleAccess {
  readonly roleId: string;
  readonly seedCode: string;
  readonly members: number;
  readonly addedKeys: readonly string[];
}

export interface PendingTeamAccess {
  readonly revision: number;
  readonly roles: readonly PendingRoleAccess[];
}

export interface TeamAccessUpdateView {
  readonly pending: PendingTeamAccess | null;
}
