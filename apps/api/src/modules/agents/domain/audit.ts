import { auditField, defineAuditAction } from '@mondapac/shared-kernel';

// The audited actions of the agents module (ADR-0045; phase 2 B1, part 3a), registered at boot
// with `registerAuditActions('agents', AGENTS_AUDIT_ACTIONS)`. Ids, integers, enums and instants
// only: never the code, the email or their HMACs (ADR-0009).

/** The audit target type of a join code; the target id is its `code_id`. */
export const JOIN_CODE_TARGET = 'agents.join-code';

/**
 * A senior admin issued a join code for one email, with a fresh two-step code (ADR-0045
 * decision 3). `startingRateBps` absent: the settings default at the join.
 */
export const JoinCodeIssuedAudit = defineAuditAction({
  action: 'agents.join-code.issued',
  targetType: JOIN_CODE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    invitationId: auditField.id(),
    expiresAt: auditField.instant(),
    startingRateBps: auditField.optional(auditField.integer()),
  },
});

/** An admin revoked an open join code; its agent invitation is revoked after it. */
export const JoinCodeRevokedAudit = defineAuditAction({
  action: 'agents.join-code.revoked',
  targetType: JOIN_CODE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { invitationId: auditField.id() },
});

/** Why a code was closed other than by a redemption or a revocation. */
export const JOIN_CODE_CLOSE_CAUSES = ['expired', 'dead', 'invitation-refused'] as const;

/**
 * A join code was closed: an expired or dead code of the same email before a new issue, or the
 * code just stored when identity refused its invitation (nothing was sent).
 */
export const JoinCodeClosedAudit = defineAuditAction({
  action: 'agents.join-code.closed',
  targetType: JOIN_CODE_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { cause: auditField.enumOf(JOIN_CODE_CLOSE_CAUSES) },
});

export const AGENTS_AUDIT_ACTIONS = [
  JoinCodeIssuedAudit,
  JoinCodeRevokedAudit,
  JoinCodeClosedAudit,
] as const;
