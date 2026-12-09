import { auditField, defineAuditAction } from '@mondapac/shared-kernel';
import { USER_GROUPS } from './assistant-settings';
import { CHANGE_SET_KINDS } from './change-set';

// The audited action of assistant (settings), registered at boot with
// `registerAuditActions('assistant', ASSISTANT_AUDIT_ACTIONS)`. An audit field holds no free text,
// so the row names the versions, the kill switch, who may chat and the retention (the spend caps
// only on rows before AI Gateway G4d2);
// every value before and after is in the
// insert-only `assistant.settings` history, which is part of the audit evidence: it must never be
// granted UPDATE or DELETE.

/** The audit target type of the assistant settings. */
export const ASSISTANT_SETTINGS_TARGET = 'assistant.settings';

const SNAPSHOT = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  users: auditField.enumOf(USER_GROUPS),
  /** The retention in days for a signed-in customer: 0 (none), 30 or 365. */
  retentionDays: auditField.integer(),
  /**
   * The spend caps in US cents, on the rows written before AI Gateway G4d2 only: the caps are the
   * gateway's since (`settings.ai-cap.changed`), and no new row names them. Kept optional so the
   * older rows stay described by the catalogue.
   */
  dailySpendCapUsdCents: auditField.optional(auditField.integer()),
  monthlySpendCapUsdCents: auditField.optional(auditField.integer()),
};

/** An admin changed the Market's assistant settings. `version` 0 is the built-in default. */
export const AssistantSettingsChanged = defineAuditAction({
  action: 'assistant.settings.changed',
  targetType: ASSISTANT_SETTINGS_TARGET,
  targetId: auditField.enumOf(['assistant-settings'] as const),
  actors: ['authenticated'],
  before: SNAPSHOT,
  after: SNAPSHOT,
});

/**
 * An admin took an internal preview token to the storefront (stage 0, B4). The row says when it
 * expires; the token itself is never recorded.
 */
export const AssistantPreviewTokenIssued = defineAuditAction({
  action: 'assistant.preview-token.issued',
  targetType: ASSISTANT_SETTINGS_TARGET,
  targetId: auditField.enumOf(['assistant-settings'] as const),
  actors: ['authenticated'],
  after: { expiresAt: auditField.instant() },
});

/** The audit target type of the seller assistant settings (seller assistant phase 0). */
export const ASSISTANT_SELLER_SETTINGS_TARGET = 'assistant.seller-settings';

const SELLER_SNAPSHOT = {
  version: auditField.integer(),
  enabled: auditField.boolean(),
  userMessagesPer10Minutes: auditField.integer(),
  sellerFilesPerHour: auditField.integer(),
  liveChangeSetsPerSeller: auditField.integer(),
  maxRowsPerFile: auditField.integer(),
  /** The features the Market offers, as a count; the list is on the settings row. */
  features: auditField.integer(),
  /** 0 (no text kept) or 30. */
  retentionDays: auditField.integer(),
};

/**
 * A senior admin changed the Market's seller assistant settings (design section 13). Every value
 * before and after, and the reason given for switching it off, are on the insert-only
 * `assistant.seller_settings` rows (part of the audit evidence; never UPDATE or DELETE).
 */
export const AssistantSellerSettingsChanged = defineAuditAction({
  action: 'assistant.seller-settings.changed',
  targetType: ASSISTANT_SELLER_SETTINGS_TARGET,
  targetId: auditField.enumOf(['seller-assistant-settings'] as const),
  actors: ['authenticated'],
  before: SELLER_SNAPSHOT,
  after: SELLER_SNAPSHOT,
});

/** The audit target type of a seller assistant conversation (phase 1: its change sets). */
export const ASSISTANT_SELLER_CONVERSATION_TARGET = 'assistant.seller-conversation';

/**
 * The seller assistant made a change set in a seller user's conversation (design section 12, build
 * phase 1). Counts only, never a value, a product or the conversation's text: the kind, how many
 * rows of each kind, how many the user's rights withheld, and when it expires. The target is the
 * conversation (the set's own id is random, not an audit id); the set itself is in
 * `assistant.change_sets` until the purge.
 */
export const AssistantChangeSetCreated = defineAuditAction({
  action: 'assistant.change-set.created',
  targetType: ASSISTANT_SELLER_CONVERSATION_TARGET,
  targetId: auditField.id(),
  actors: ['authenticated'],
  after: {
    kind: auditField.enumOf(CHANGE_SET_KINDS),
    rows: auditField.integer(),
    priceRows: auditField.integer(),
    stockRows: auditField.integer(),
    draftRows: auditField.integer(),
    /** Rows left out because the user may not change that value (no price or stock key). */
    withheld: auditField.integer(),
    expiresAt: auditField.instant(),
  },
});

export const ASSISTANT_AUDIT_ACTIONS = [
  AssistantSettingsChanged,
  AssistantPreviewTokenIssued,
  AssistantSellerSettingsChanged,
  AssistantChangeSetCreated,
] as const;
