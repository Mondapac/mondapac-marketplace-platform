import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { AUTOMATIC_MAILS } from './automatic-mail';
import { MAIL_TEXT_ACTIONS, MAIL_TEXT_CHANGE_KINDS } from './mail-text';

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

/**
 * An admin changed when an automatic email goes out, after a two-step code for this change. The
 * hours are those of `AutomaticMailHours`; `stopHours` is null but for a coupon; version 0 before is
 * the time of the code. The reason is kept with the change, in `notifications.automatic_mail_times`.
 */
export const AutomaticMailTimesChanged = defineAuditAction({
  action: 'notifications.automatic-mail.times-changed',
  targetType: 'notifications.automatic-mail',
  targetId: auditField.enumOf(AUTOMATIC_MAILS),
  actors: ['authenticated'],
  before: {
    startHours: auditField.integer(),
    stopHours: auditField.optional(auditField.integer()),
    version: auditField.integer(),
  },
  after: {
    startHours: auditField.integer(),
    stopHours: auditField.optional(auditField.integer()),
    version: auditField.integer(),
    notBefore: auditField.optional(auditField.instant()),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

// The texts of the emails: the row names the versions and the kind of the change. The words are in
// `notifications.mail_text_revisions`, which nobody can change; a draft is kept only as it is now.

/** The audit target type of the text of one email in one state. */
export const MAIL_TEXT_TARGET = 'notifications.mail-text';

/** An admin saved a draft: written, put back to the default, or taken from the history. */
export const MailTextDraftSaved = defineAuditAction({
  action: 'notifications.mail-text.draft-saved',
  targetType: MAIL_TEXT_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: {
    version: auditField.integer(),
    source: auditField.enumOf(['written', 'default', 'history'] as const),
    fromRevision: auditField.optional(auditField.integer()),
  },
});

export const MailTextDraftDiscarded = defineAuditAction({
  action: 'notifications.mail-text.draft-discarded',
  targetType: MAIL_TEXT_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { version: auditField.integer() },
  after: { version: auditField.integer() },
});

/** The text in force changed. `requestId`: a review was rejected, so the text before is back. */
export const MailTextPublished = defineAuditAction({
  action: 'notifications.mail-text.published',
  targetType: MAIL_TEXT_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  before: { version: auditField.integer(), revision: auditField.integer() },
  after: {
    version: auditField.integer(),
    revision: auditField.integer(),
    kind: auditField.enumOf(MAIL_TEXT_ACTIONS),
    changeKind: auditField.enumOf(MAIL_TEXT_CHANGE_KINDS),
    requestId: auditField.optional(auditField.id()),
    stepUpSessionId: auditField.optional(auditField.id()),
    stepUpVerifiedAt: auditField.optional(auditField.instant()),
  },
});

/** Every edited text was taken out of force at once; each text has its own row beside this one. */
export const MailTextsReturned = defineAuditAction({
  action: 'notifications.mail-texts.returned',
  targetType: 'notifications.mail-texts-return',
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    mails: auditField.integer(),
    stepUpSessionId: auditField.id(),
    stepUpVerifiedAt: auditField.instant(),
  },
});

/** The most emails one request tests. */
export const MAX_MAILS_PER_TEST = 10;

/**
 * An admin sent tests to their own address; written before they leave. `drafts`: how many had words that
 * are not published. `textIds`: the texts that anybody ever edited; a test of a default names none.
 */
export const MailTextsTested = defineAuditAction({
  action: 'notifications.mail-texts.tested',
  targetType: 'notifications.mail-texts-test',
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    mails: auditField.integer(),
    drafts: auditField.integer(),
    textIds: auditField.listOf(auditField.id(), MAX_MAILS_PER_TEST),
  },
});

const MAIL_BLOCK_TARGET = 'notifications.mail-block';

/** An admin asked whether an address is blocked. The row never holds the address, nor its mark. */
export const MailBlockLookedUp = defineAuditAction({
  action: 'notifications.mail-block.looked-up',
  targetType: MAIL_BLOCK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { blocked: auditField.boolean() },
});

/** An admin let mail go to an address again; `blocks`: how many stood against it. */
export const MailBlockReleased = defineAuditAction({
  action: 'notifications.mail-block.released',
  targetType: MAIL_BLOCK_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: { blocks: auditField.integer() },
});

/** An admin sent themselves a test through Amazon SES; written before it leaves. */
export const EmailSendingTested = defineAuditAction({
  action: 'notifications.email-sending.tested',
  targetType: 'notifications.email-sending-test',
  targetId: auditField.id(),
  actors: ['authenticated'],
});

export const NOTIFICATIONS_AUDIT_ACTIONS = [
  AutomaticMailSwitched,
  AutomaticMailTimesChanged,
  EmailSendingTested,
  MailBlockLookedUp,
  MailBlockReleased,
  MailTextDraftDiscarded,
  MailTextDraftSaved,
  MailTextPublished,
  MailTextsReturned,
  MailTextsTested,
  SupportContactChanged,
] as const;
