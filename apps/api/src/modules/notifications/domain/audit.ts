import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { AUTOMATIC_MAILS } from './automatic-mail';

// The audited actions of notifications, registered at boot with
// `registerAuditActions('notifications', NOTIFICATIONS_AUDIT_ACTIONS)`. An audit field cannot hold
// an email address (no free text), so the row of the support contact names the versions; the addresses before and after
// are in the insert-only `notifications.support_contacts` history, which is part of the audit
// evidence: it must never be granted UPDATE or DELETE.

/** The audit target type of the support contact setting. */
export const SUPPORT_CONTACT_TARGET = 'notifications.support-contact';

/** An admin changed the Market's support email. `version` 0 is the config default. */
export const SupportContactChanged = defineAuditAction({
  action: 'notifications.support-contact.changed',
  targetType: SUPPORT_CONTACT_TARGET,
  targetId: auditField.enumOf(['support-email'] as const),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer() },
});

/** An admin switched an automatic email to customers on (with a two-step code) or off. */
export const AutomaticMailSwitched = defineAuditAction({
  action: 'notifications.automatic-mail.switched',
  targetType: 'notifications.automatic-mail',
  targetId: auditField.enumOf(AUTOMATIC_MAILS),
  actors: ['authenticated'],
  before: { isOn: auditField.boolean(), version: auditField.integer() },
  after: {
    isOn: auditField.boolean(),
    version: auditField.integer(),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

export const NOTIFICATIONS_AUDIT_ACTIONS = [AutomaticMailSwitched, SupportContactChanged] as const;
