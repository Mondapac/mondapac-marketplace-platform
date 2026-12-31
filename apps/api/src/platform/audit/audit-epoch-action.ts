import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { EPOCH_REASONS } from './audit-chain-epochs';

/**
 * An operator opened a new epoch of the Market's chain (platform-audit.md 9.1). Who it was stands in
 * the operator log, under the same correlation id.
 */
export const AuditEpochOpenedAudit = defineAuditAction({
  action: 'platform.audit.epoch-opened',
  targetType: 'platform.audit.chain',
  targetId: auditField.enumOf(['market'] as const),
  actors: ['system'],
  after: {
    epoch: auditField.integer(),
    reason: auditField.enumOf(EPOCH_REASONS),
    /** The seal it continues from. */
    genesisEpoch: auditField.integer(),
    genesisPosition: auditField.integer(),
    /** The last position it closes, and where the copy outside first disagreed. */
    closedHead: auditField.integer(),
    disputedFrom: auditField.optional(auditField.integer()),
    /** What the full check before it found. */
    findings: auditField.integer(),
  },
});
