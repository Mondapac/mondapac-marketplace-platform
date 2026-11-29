/** The team list as `GET identity/admin/team` answers (AdminTeamPageView); instants are ISO strings. */
export interface ActionHint {
  readonly allowed: boolean;
  readonly code: string | null;
}

export interface TeamRole {
  readonly roleId: string;
  readonly kind: 'system' | 'default' | 'custom';
  readonly seedCode: string | null;
  /** The name of a custom role (personal free text); null for a seeded one, absent from an older API. */
  readonly name?: string | null;
}

export interface AccountRow {
  readonly type: 'account';
  readonly accountId: string;
  readonly email: string;
  readonly displayName: string | null;
  readonly status: 'active' | 'disabled';
  readonly self: boolean;
  readonly role: TeamRole | null;
  readonly actions: {
    readonly changeRole: ActionHint;
    readonly disable: ActionHint;
    readonly enable: ActionHint;
    readonly resetSecondFactor: ActionHint;
  };
}

export interface InvitationRow {
  readonly type: 'invitation';
  readonly invitationId: string;
  readonly email: string;
  readonly role: TeamRole | null;
  readonly invitedByAccountId: string | null;
  /** `awaiting-approval`: a sensitive role's invitation, not sent until another admin approves. */
  readonly status: 'pending' | 'expired' | 'awaiting-approval';
  readonly createdAt: string;
  readonly expiresAt: string | null;
  readonly actions: { readonly resend: ActionHint; readonly revoke: ActionHint };
}

export type TeamRow = AccountRow | InvitationRow;

/** Whether the Market reviews people changes; a change then needs a note for the reviewers. */
export interface PeopleReview {
  readonly reviewed: boolean;
  readonly risk: 'low' | 'medium' | 'high';
}

export interface TeamPage {
  readonly items: readonly TeamRow[];
  readonly next: string | null;
  /** Absent only in an answer from an older API: read as not reviewed. */
  readonly review?: PeopleReview;
}

/** One entry of `GET identity/admin/roles`. `grantable` is a hint; the commands check again. */
export interface PlatformRole {
  readonly roleId: string;
  readonly kind: 'system' | 'default' | 'custom';
  readonly seedCode: string | null;
  /** The name of a custom role (personal free text); null for a seeded one, absent from an older API. */
  readonly name?: string | null;
  readonly permissionCount: number;
  readonly grantable: boolean;
  /**
   * The Platform Administrator or a role with a protected permission: where people is reviewed,
   * an invitation to it waits for another admin's approval. Absent from an older API: false.
   */
  readonly sensitive?: boolean;
}
