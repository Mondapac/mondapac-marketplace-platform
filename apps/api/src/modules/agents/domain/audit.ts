import { auditField, defineAuditAction } from '@mondapac/shared-kernel';

// The audited actions of the agents module (ADR-0045; phase 2 B1, parts 3a and 3b), registered at boot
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

/** The audit target type of an agent; the target id is its `agent_id`. */
export const AGENT_TARGET = 'agents.agent';

/** How the agents row was written: by the join, or by the agent finishing an interrupted join. */
export const AGENT_JOIN_PATHS = ['join', 'redeem'] as const;

/**
 * An agent joined (ADR-0045 decision 3, "issue and join are audited with the issuing admin's
 * id"; part 3b): the code was redeemed by the new agent account and the agents row written. At
 * the join the actor is `ANONYMOUS`, bound to the agent invitation (`boundSubjectId`); at
 * `POST agents/me/redeem` it is the agent itself. Ids and the path only: never the name, the
 * address or the business identifier.
 */
export const AgentJoinedAudit = defineAuditAction({
  action: 'agents.agent.joined',
  targetType: AGENT_TARGET,
  targetId: auditField.id(),
  actors: ['anonymous', 'authenticated'],
  after: {
    accountId: auditField.id(),
    codeId: auditField.id(),
    issuedBy: auditField.id(),
    path: auditField.enumOf(AGENT_JOIN_PATHS),
    boundSubjectId: auditField.id(),
  },
});

/**
 * A join code took its fifth wrong code and was closed in the same update (ADR-0045 decision 3:
 * "dead after 5 wrong attempts"). The actor is `ANONYMOUS`, bound to the code's invitation. The
 * four wrong codes before it are counted on the row and logged, not audited.
 */
export const JoinCodeDeadAudit = defineAuditAction({
  action: 'agents.join-code.dead',
  targetType: JOIN_CODE_TARGET,
  targetId: auditField.id(),
  actors: ['anonymous'],
  after: {
    failedAttempts: auditField.integer(),
    boundSubjectId: auditField.id(),
  },
});

export const AGENTS_AUDIT_ACTIONS = [
  JoinCodeIssuedAudit,
  JoinCodeRevokedAudit,
  JoinCodeClosedAudit,
  JoinCodeDeadAudit,
  AgentJoinedAudit,
] as const;
