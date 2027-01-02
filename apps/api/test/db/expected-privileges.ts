/**
 * Every privilege a migration grants, checked in (docs/design/data/platform.md 10.2 and 10.5
 * guard 1). `privileges.db-spec.ts` compares the catalogs of the migrated database with this
 * map; a migration that grants, revokes or adds a table changes this file in the same PR.
 * The grantees are the group role `mondapac_app` and, for the few extra rights of the worker and of the
 * operator commands, their groups `mondapac_worker` and `mondapac_operator`; the owner's own privileges are not listed.
 */
export interface ExpectedPrivileges {
  /** Schema-level privileges of `mondapac_app`, by schema. */
  readonly schemas: Readonly<Record<string, readonly string[]>>;
  /**
   * Every table of every schema that is not PostgreSQL's own, with the table-level privileges
   * of `mondapac_app` and the columns it may UPDATE when it has no table-level UPDATE.
   */
  readonly tables: Readonly<
    Record<string, { readonly table: readonly string[]; readonly columnUpdate: readonly string[] }>
  >;
  /** The columns `mondapac_app` may INSERT, by table, where it has no table-level INSERT. */
  readonly columnInsert: Readonly<Record<string, readonly string[]>>;
  /**
   * What `mondapac_worker` holds on top of `mondapac_app`, by table: table-level privileges only.
   * The worker's group is a member of `mondapac_app`, so a right both have stands above, once.
   */
  readonly workerTables: Readonly<Record<string, readonly string[]>>;
  /** The same for `mondapac_operator`, the group of the operator commands' login. */
  readonly operatorTables: Readonly<Record<string, readonly string[]>>;
  /** The columns `mondapac_worker` alone may UPDATE, by table. */
  readonly workerColumnUpdate: Readonly<Record<string, readonly string[]>>;
  /**
   * Extensions the migrations install, each with its schema. A member function of a mapped
   * extension may be executable by PUBLIC (its owner is a superuser, so the migration role
   * cannot revoke that) only while the schema stays closed to the application: no `USAGE`, no
   * `CREATE` for anyone but its owner, and on nobody's `search_path` (platform.md 10.5 guard 1,
   * docs/design/data/sellers.md 9.2 and 9.6). Never `public`.
   */
  readonly extensions: Readonly<Record<string, string>>;
  /** Every SECURITY DEFINER function (`schema.name(arguments)`), with why it is one. */
  readonly securityDefinerFunctions: Readonly<Record<string, string>>;
}

export const EXPECTED_PRIVILEGES: ExpectedPrivileges = {
  schemas: {
    // No privilege for the application on `extensions` (see `extensions` below).
    extensions: [],
    identity: ['USAGE'],
    inventory: ['USAGE'],
    cart: ['USAGE'],
    ordering: ['USAGE'],
    payments: ['USAGE'],
    platform: ['USAGE'],
    catalog: ['USAGE'],
    certification: ['USAGE'],
    commission_payouts: ['USAGE'],
    wallet: ['USAGE'],
    reviews: ['USAGE'],
    lists: ['USAGE'],
    memberships: ['USAGE'],
    agents: ['USAGE'],
    loyalty: ['USAGE'],
    marketing: ['USAGE'],
    settings: ['USAGE'],
    promotions: ['USAGE'],
    reporting: ['USAGE'],
    customers: ['USAGE'],
    engagement: ['USAGE'],
    assistant: ['USAGE'],
    languages: ['USAGE'],
    legal: ['USAGE'],
    tax: ['USAGE'],
    storefront: ['USAGE'],
    blog: ['USAGE'],
    pricing: ['USAGE'],
    sellers: ['USAGE'],
    shipping: ['USAGE'],
    notifications: ['USAGE'],
    search: ['USAGE'],
    security: ['USAGE'],
    system_requests: ['USAGE'],
  },
  workerTables: {
    'platform.audit_log_seal': ['INSERT'],
    'platform.audit_chain_checkpoint': ['INSERT'],
    'platform.audit_check_findings': ['INSERT'],
    'platform.audit_check_runs': ['INSERT'],
  },
  // docs/design/data/platform.md 11.13: only an operator opens an epoch, with its genesis checkpoint.
  operatorTables: {
    'platform.audit_chain_epochs': ['INSERT'],
    'platform.audit_chain_checkpoint': ['INSERT'],
  },
  // docs/design/data/platform.md 11.16: the results of the audit check.
  // 11.16: the API asks for a check; only the worker says that a request was answered.
  columnInsert: {
    'platform.audit_check_requests': [
      'id',
      'market_id',
      'requested_at',
      'requested_by',
      'tenant_id',
    ],
  },
  workerColumnUpdate: {
    'platform.audit_check_findings': [
      'alert_event_id',
      'alerted_at',
      'cleared_at',
      'last_run_id',
      'last_seen_at',
      'state',
    ],
    'platform.audit_check_requests': ['closed_at', 'run_id'],
    'platform.audit_check_runs': [
      'anchors',
      'finished_at',
      'findings',
      'from_seq',
      'pinned_head',
      'seals_checked',
      'state',
    ],
  },
  tables: {
    // docs/design/data/identity.md section 7: DELETE only for the unverified purge and erasure
    // (A2, H5); the credential goes with its account by the cascade, so it has no DELETE.
    'identity.accounts': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.password_credentials': {
      table: ['INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/identity.md section 7 (slice 2): sessions and throttle counters are
    // ordinary tables (revocation, the last_seen_at write, the purge, a cleared counter); sign-in
    // records are append-only with retention, so no UPDATE (H6).
    'identity.sessions': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.sign_in_records': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'identity.sign_in_throttles': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/identity.md section 7 (PM2): the envelope is immutable to the application.
    'identity.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // docs/design/data/identity.md section 7 (slice 3): a link row is reused per account and
    // purpose and purged when consumed or expired; the inbox gets DELETE with its prune job.
    'identity.one_time_links': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer sign-in phase 1: one code request per address, replaced by a new one, changed by
    // guarded updates (store, attempt, verify, complete) and purged when it can no longer be used.
    // Marketing 3.1e: a request is replaced by a new row, so only the hash and the attempts change.
    'identity.credit_confirmation_codes': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'code_hash'],
    },
    'identity.email_sign_in_codes': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // Guest sign-up phase 4 (Google One Tap): rows are added and deleted, never changed.
    'identity.one_tap_tokens': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // SEL-08 (ADR-0088): who, whom, why and until when are written once.
    'identity.acting_sessions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'ended_at',
        'ended_reason',
        'handover_hash',
        'last_seen_at',
        'redeemed_at',
        'token_hash',
      ],
    },
    'identity.acting_session_views': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // ADR-0071 decision 6: as the sign-in codes, for a seller sign-up.
    'identity.seller_sign_up_requests': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // Seller sign-up 4.2: when a sign-up started is written once.
    'identity.seller_sign_up_journeys': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['email_proven_at', 'had_account', 'request_id', 'seller_id'],
    },
    // docs/design/data/identity.md section 7 (slice 5): ordinary tables, except the keys of a
    // role, which are added or removed and never edited.
    'identity.seller_access': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/agents.md section 1 (ADR-0045 decision 5): an agent's access state, never
    // deleted; only the state, its instant and the version change.
    'identity.agent_access': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['state', 'state_changed_at', 'version'],
    },
    'identity.seller_step_up_policies': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.step_up_proofs': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.seller_memberships': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.roles': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'identity.role_permissions': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Seller panel upgrade 0.3 (R15): keys that wait for a store's confirmation, added or removed by
    // the seed; and the revisions a store reached, append-only by privilege.
    'identity.role_access_additions': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'identity.seller_team_access': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'identity.role_assignments': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/identity.md section 7 (slice 7): ordinary tables; recovery codes are
    // replaced at regeneration (DELETE), voided challenges and a reset factor are deleted.
    'identity.second_factors': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.recovery_codes': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.sign_in_challenges': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'identity.invitations': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/identity.md section 7 (slice 9; H6): a decision is append-only by privilege.
    'identity.access_decisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Sellers design R-7: one more application, append-only as the decisions.
    'identity.reapply_allowances': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Social sign-in: a provider identity is written once; it goes with its account (cascade).
    'identity.external_identities': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Customers admin email change (Hassan M1): one notice per confirmed change, written once and
    // deleted once by its handler; never updated.
    'identity.email_change_notices': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing 3.2 (R22): the one change of a mark is the cut from its erased account.
    'identity.email_marks': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['account_id', 'expires_at'],
    },
    // Guest sign-up 1.2: replaced when an unconfirmed account is claimed, purged by day 34; the totals
    // of a day are written once; the counts are added to by the upsert.
    'identity.sign_up_sources': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['arm', 'created_day', 'source'],
    },
    'reporting.guest_sign_up_days': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'engagement.sign_up_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'account_created',
        'closed',
        'code_confirmed',
        'code_requested',
        'reached',
        'shown',
        'updated_at',
      ],
    },
    'platform.audit_log': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/platform.md 11.6: only the worker inserts (`workerTables`).
    'platform.audit_log_seal': { table: ['SELECT'], columnUpdate: [] },
    'platform.audit_chain_checkpoint': { table: ['SELECT'], columnUpdate: [] },
    'platform.audit_chain_epochs': { table: ['SELECT'], columnUpdate: [] },
    // 11.16: the worker writes the results (`workerTables`, `workerColumnUpdate`); the API only
    // asks for a check.
    'platform.audit_check_runs': { table: ['SELECT'], columnUpdate: [] },
    'platform.audit_check_findings': { table: ['SELECT'], columnUpdate: [] },
    'platform.audit_check_requests': { table: ['SELECT'], columnUpdate: [] },
    // SOC package 1 (docs/design/data/platform.md 13): insert-only events; DELETE
    // for the retention job only, which a trigger refuses for a row younger than its floor.
    'platform.security_events': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.security_events_archive': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer assistant package 1 (identity design 13): the shared rate-limit counters, counted
    // and purged by the PostgreSQL store of rate-limiter-flexible.
    'platform.rate_limit_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // AI Gateway G2 (docs/design/data/platform.md 14): a call row is written once and purged;
    // day rows and budget counters are incremented and purged; a reservation is inserted and
    // deleted (settle, sweep), never updated.
    'platform.ai_calls': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.ai_usage_days': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'platform.ai_budget_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'platform.ai_budget_reservations': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // AI Gateway G6d3 (platform-ai.md, Built in G6d3): an in-house rollback is inserted once and
    // never changed; the gateway reads the latest per task type.
    'platform.ai_in_house_rollbacks': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // AI Gateway G4c (platform-ai.md section 10): runs are enqueued, claimed, renewed, finished and
    // purged; a capability's verdict is set; samples are inserted once and purged with their run;
    // a playground day is counted and purged.
    'platform.ai_evaluation_runs': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['ended_at', 'lease_token', 'lease_until', 'started_at', 'status'],
    },
    'platform.ai_evaluation_capabilities': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['verdict'],
    },
    'platform.ai_evaluation_samples': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.ai_playground_days': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['runs'],
    },
    // ADR-0060 phase 1 (migration 20261219020000_platform_service_areas): the ServiceArea store
    // is read and seeded; phase 2 (20261219050000_service_area_switch_grant) adds the switches'
    // column UPDATE grant; phase 3 (20261219220000_service_area_edit_grant) the names, region and
    // archive columns, the postcode-entry DELETE and the outline rebuild; phase 5
    // (20261220010000_service_area_fleets) the fleets per area (an edit replaces them) and the
    // once-per-Market fleet seed marker. History is insert-only (trigger), code never in a grant.
    'platform.service_areas': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'archived_by_account_id',
        'delivery_enabled',
        'names',
        'region',
        'seller_onboarding_enabled',
        'updated_at',
        'updated_by_account_id',
        'version',
      ],
    },
    'platform.service_area_postcodes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.service_area_outlines': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['boundary', 'built_at', 'postcodes', 'source', 'version'],
    },
    // Connections (ADR-0080): a change writes the next version and its history row; an entered set is
    // applied, given an end and erased, never changed otherwise and never deleted (triggers).
    'platform.service_connections': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'confirmed_value_id',
        'current_value_id',
        'last_action',
        'previous_value_id',
        'updated_at',
        'updated_by_account_id',
        'version',
      ],
    },
    'platform.service_connection_values': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'applied_at',
        'erased_at',
        'expires_at',
        'sealed_fields',
        'wrapped_key',
        'wrapping_key_id',
      ],
    },
    'platform.service_connection_checks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['checked_at', 'checked_by_account_id', 'outcome'],
    },
    'platform.service_connection_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'platform.service_connection_events': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'platform.service_area_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'platform.service_area_fleets': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'platform.service_area_fleet_seeds': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/identity.md section 7 (slice 3; PM3): the envelope copy is immutable to
    // the application; DELETE arrives with the prune job.
    'platform.event_delivery': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'dead_at',
        'delivered_at',
        'error_code',
        'next_attempt_at',
        'status',
      ],
    },
    // docs/design/data/identity.md section 7 (PF 4): a tombstone, no DELETE; the identity
    // columns are frozen by the trigger as well.
    'platform.stripe_server_mode': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'platform.subject_keys': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['wrapped_key', 'wrapping_key_id', 'rewrapped_at', 'destroyed_at'],
    },
    // docs/design/data/sellers.md section 8 (slice 1): the outbox is immutable to the application
    // but for the relay's mark; the inbox gets DELETE with the prune job; the four roots have no
    // DELETE until the purge of slice 18.
    // docs/design/data/certification.md section 8 (migration 1): outbox and inbox as every module;
    // the type root and the issuers change only the listed columns (code, verification mode and
    // type are immutable); the root of a seller certificate is mutable; revisions, submissions and
    // decisions are insert-only, backed by the triggers of 6.1.
    'certification.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'certification.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.certification_types': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_revision_id', 'status', 'version'],
    },
    'certification.certification_type_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.issuers': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'accreditation_number',
        'display_name',
        'display_name_key',
        'expert_reference_ciphertext',
        'state',
        'state_changed_at',
        'state_changed_by_account_id',
        'state_changed_by_kind',
        'version',
      ],
    },
    // DELETE only for a draft that was never submitted (certificate slice 3).
    'certification.seller_certifications': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // DELETE here and on the other tables of a submission or a request: only for a seller of
    // purged_sellers (triggers; data design 10.4).
    'certification.purged_sellers': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.seller_certification_submissions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.seller_submission_decisions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Migration 2 (types registry): texts and terms are insert-only (6.1 triggers); a channel is
    // only retired; a relaxation proposal only decided; platform subject keys never change.
    'certification.type_revision_texts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.claim_terms': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The requirements of a type revision: insert-only (6.1 triggers).
    'certification.type_requirements': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.type_requirement_texts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.type_requirement_choices': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.type_requirement_choice_labels': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // The eligible activities and extra review checks of a type revision: insert-only.
    'certification.type_eligible_activities': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.type_review_checks': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.issuer_contact_channels': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['retired_at'],
    },
    'certification.relaxation_proposals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_mode',
        'decision_reason_ciphertext',
        'state',
        'version',
      ],
    },
    // The Market's rule "New certificate types need a second admin": written on its first change,
    // never deleted.
    'certification.type_approval_rules': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['second_admin_required', 'updated_at', 'updated_by_account_id', 'version'],
    },
    'certification.platform_subjects': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Migration 3 (seller certificate submit): files are written once and deleted with an unsent
    // draft; quotas and rate counters are counters; the draft links come and go; the submission
    // links and the history are append-only (triggers).
    'certification.uploaded_documents': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'certification.seller_draft_quotas': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'certification.rate_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'certification.seller_certification_draft_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.seller_submission_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // The answers to a type's requirements: replaced on a draft, insert-only on a submission.
    'certification.seller_certification_draft_answers': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.seller_submission_answers': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.seller_certification_history': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Migration 4 (admin review): checks, scope readings and issuer confirmations are append-only
    // (triggers); the two keyed indexes also get DELETE for erasure and for a removed draft file (L4).
    'certification.submission_review_checks': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.submission_scope_readings': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.seller_issuer_confirmations': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.certificate_number_index': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.document_index': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Migration 5 (issuer requests, slice 6): the typed name of a request never changes; only
    // the answer columns move, once (guard trigger). The file links are append-only.
    'certification.issuer_requests': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'answer_reason_code',
        'answered_at',
        'answered_by_account_id',
        'issuer_id',
        'state',
        'version',
      ],
    },
    'certification.issuer_request_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Migration 7 (expiry warnings, slice 9; data design 9.1): one marker per (version, threshold), insert-only
    // (data design 3.18; reject_mutation triggers), kept.
    'certification.expiry_warnings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Migration claim_policies (slice 13; data design 3.14): the root moves its pointer
    // under its version; revisions and rows are insert-only (reject_mutation triggers); a retired
    // category flag is cleared once.
    'certification.claim_basis_policies': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_revision_id', 'version'],
    },
    'certification.claim_policy_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.claim_policy_rows': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.retired_category_flags': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cleared_at', 'cleared_by_account_id'],
    },
    // Migration product_certifications (slice 14; data design 3.15, 3.16): the root moves its
    // draft, pointers, status and version; the draft's coverage is replaced whole and its editors
    // cleared on approval (DELETE); revisions, their coverage, editors and decision, the issuer
    // confirmation and the history are insert-only (reject_mutation triggers).
    'certification.product_certifications': {
      table: ['INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'certification.product_certification_draft_coverage': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.product_certification_draft_editors': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.product_certification_revisions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.product_revision_coverage': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.product_revision_editors': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.product_revision_decisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.product_issuer_confirmations': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.product_certification_history': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Migration product_documents (slice 15 part 2; data design 3.15, 3.16): the draft's files are
    // added and removed; a revision's files and its review checks are insert-only.
    'certification.product_certification_draft_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'certification.product_revision_documents': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'certification.product_revision_review_checks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'sellers.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'sellers.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.seller_files': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // ADR-0040 decision 4 (package 4a): a seller's activity set is replaced as a whole (delete, then
    // insert); the change log is insert-only.
    'sellers.seller_business_activities': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // BUG-012 step 2: a seller's own request for activities; a save replaces the row's values.
    'sellers.seller_activity_requests': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['extra_activity_ids', 'main_activity_id', 'requested_at', 'requested_by'],
    },
    'sellers.seller_business_activity_changes': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Business activities v2 phase 3: a seller's change request; only its decision columns change.
    'sellers.seller_activity_change_requests': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['decided_at', 'decided_by', 'decision_reason', 'status', 'version'],
    },
    // Offer approval slice 4 (ADR-0051 decision 4): the Offer review flag change log is insert-only.
    'sellers.offer_review_flag_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Multi-culture package 2 (ADR-0047 decision 3): a membership is never deleted; a request, a
    // decision and a new request after a rejection update only these columns.
    'sellers.seller_cultures': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by',
        'reason',
        'requested_at',
        'requested_by',
        'status',
        'updated_at',
        'version',
      ],
    },
    // The dated limits an admin sets: a change is added, then approved or cancelled; a trigger holds
    // which step may change what. The other row serialises the writers of one Market.
    'sellers.limit_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    'sellers.limit_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'approved_by',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'starts_at',
      ],
    },
    // Order alerts of a shop (panel sound phase 1): never deleted; a save updates only the choices.
    'sellers.seller_order_alerts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'phone_notifications',
        'repeat_until_answered',
        'tone',
        'updated_at',
        'updated_by_account_id',
        'version',
        'volume',
      ],
    },
    // The lasting mark of a purged application (seller sign-up PR 0.6b), as pricing.purged_sellers. The
    // DELETE of the sellers and pricing tables that carry a `_delete_only_when_purged` or `_no_delete`
    // trigger works for a marked seller only.
    'sellers.purged_applications': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['access_erased_at'],
    },
    // A store's hours (ADR-0064): its row stays; a save replaces the periods and special days.
    'sellers.store_hours': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['hours_version', 'updated_at', 'updated_by_account_id', 'version'],
    },
    // The status of a store (ADR-0064): history; only its end is written later.
    'sellers.store_status_periods': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['ended_at', 'ended_by_account_id'],
    },
    'sellers.store_hours_periods': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.store_special_days': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.store_special_day_periods': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'sellers.seller_admin_settings': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'sellers.seller_tax_profiles': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'sellers.store_profiles': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // docs/design/data/sellers.md section 8 (slice 2): a slug and its holder never change, only
    // its state; DELETE arrived in slice 5 (Q-M21, section 22: a never-public held row is
    // released by the seller before approval, by an admin, or by the purge); rate counters are
    // reserved, released (the two reviewer-notice kinds, 3.11) and purged after 48 hours.
    'sellers.shop_slugs': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['ever_public', 'retired_at', 'state', 'version'],
    },
    // Editable service area names (ADR-0041): a name is set, changed (name, updater, time) and
    // deleted to restore the configured name.
    'sellers.service_area_names': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['name', 'updated_at', 'updated_by'],
    },
    // docs/design/data/sellers.md section 8 (slice 3): a tax registration period is inserted,
    // closed (valid_to), marked as replaced by an admin's correction (tax section PR 0.5) and, while
    // it has not started, deleted.
    'sellers.tax_registration_periods': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['replaced_at', 'replaced_by_period_id', 'valid_to'],
    },
    // Tax section PR 0.5 (ADR-0073 decisions 3.1 and 10): the register's answers and the admins'
    // changes are insert-only; a draft is written once and deleted; a standing moves with each check;
    // an evidence file gets its change and, after its retention period, the instant it was removed.
    'sellers.register_check_log': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The sweep of the buying gate (tax section PR 0.6) writes one row per seller and moves it.
    'sellers.buying_gate_states': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'closed_reason', 'version'],
    },
    // Sellers without a payout account (lawyer's answer 8): what the seller was told never changes.
    'sellers.payout_account_cases': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'checking',
        'closed_at',
        'reminded_at',
        'review_notice_at',
        'stopped_notice_at',
        'stops',
        'told_at',
        'version',
      ],
    },
    // Requests to accept the Seller terms (lawyer's answer 10): what the seller was told never changes.
    // Seller sign-up PR 4.1; a trigger lets only the purge delete a row.
    'sellers.application_reminders': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['last_sent_at', 'sent_count', 'stopped_at'],
    },
    'sellers.terms_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'accepted_at',
        'closed_at',
        'reminded_at',
        'stopped_notice_at',
        'stops',
        'told_at',
        'version',
      ],
    },
    'sellers.tax_registration_standings': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'confirmed_against',
        'deadline_at',
        'differs_since',
        'identifier_index',
        'last_checked_at',
        'last_result',
        'settled_at',
        'settled_by',
        'version',
      ],
    },
    'sellers.tax_registration_drafts': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.tax_registration_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.tax_reports': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['closed_at', 'refusal', 'status', 'version'],
    },
    'sellers.tax_evidence_files': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['change_id', 'purged_at'],
    },
    // Seller health (package 3): counters and snapshots are set by the rollup and replaced on a
    // recalculation; deleted only by the retention purge (400 days).
    'sellers.seller_health_days': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'sellers.seller_health_snapshots': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // Seller health requests: inserted, then finished once (status and finished_at); finished
    // rows are deleted by the retention purge (30 days).
    'sellers.seller_health_requests': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['finished_at', 'status'],
    },
    // Seller sign-up journey PR 1.4: who asked, for which postcode and under which text never changes.
    'sellers.area_waiting_entries': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['confirmed_at', 'mail_attempts', 'next_mail_at'],
    },
    'sellers.rate_counters': { table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // docs/design/data/sellers.md section 8 (slice 4a): the latest register result per file and
    // value is written and rewritten; DELETE arrives with the purge of slice 18.
    'sellers.register_checks': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/sellers.md sections 3.3, 3.6, 3.13 (slice 7a-decide): a review check is
    // recorded again in place; a claim is inserted or released, never changed; a flag is raised
    // and later cleared, its other columns fixed.
    'sellers.review_checks': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // ADR-0071 decision 1: a changes request and its marks never change; only the submission window
    // that got the request's one extra submission is written later.
    'sellers.change_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['extra_submission_window_at'],
    },
    'sellers.change_request_marks': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.identifier_claims': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.admin_flags': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['cleared_at', 'cleared_by_account_id'],
    },
    // docs/design/data/sellers.md section 8 (slice 5, section 22): a revision's content never
    // changes by privilege; only the status columns do. DELETE is the purge's (18).
    'sellers.business_file_revisions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        // The one change of a content: without a name the register withdrew (a trigger holds it).
        'business_name_from_register',
        'content_ciphertext',
        'content_hash',
        'decided_at',
        'decided_by_account_id',
        'identity_decision_id',
        'reject_reason_code',
        'status',
        'status_changed_at',
        'withdraw_cause',
        'withdrawn_at',
        'withdrawn_by_kind',
      ],
    },
    // docs/design/data/sellers.md 3.8 (slice 12 part 2): a store profile revision is insert-only; the
    // current logo or banner row of a kind is replaced by deleting it and inserting the new one,
    // and its renditions go by the foreign key cascade.
    'sellers.store_profile_revisions': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.store_images': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'sellers.store_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/inventory.md section 7 (slice 1): the inbox gets DELETE with the prune job;
    // a seller inventory is never deleted and a source has no delete in the brief; the seller,
    // the key columns and the Default flag are immutable, so UPDATE is by column.
    'inventory.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'inventory.seller_inventories': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['low_stock_threshold', 'version'],
    },
    'inventory.sources': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['address', 'name', 'priority', 'time_zone'],
    },
    // docs/design/data/inventory.md section 7 (slice 2): the outbox is immutable to the application
    // but for the relay's mark; stock items are retired, never deleted, and their key columns never
    // change; the ledger is append-only by privilege; a tombstone is inserted or cleared, never
    // edited; the signal's key columns never change.
    'inventory.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'inventory.stock_items': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['hold_seq', 'on_hand', 'retired_at', 'version'],
    },
    'inventory.stock_movements': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'inventory.availability_signals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'only_left', 'status', 'version'],
    },
    // Append-only: written by the trigger on availability_signals.
    'inventory.availability_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'inventory.retirements': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/inventory.md section 7 (slices 4 and 5): a reservation's expiry and a line's
    // quantity and sell-unit ids never change; DELETE on reservations is for the prune job only
    // (lines go by cascade); an Offer's purchase limit is cleared by deleting it.
    'inventory.reservations': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['release_cause', 'status', 'status_changed_at', 'version'],
    },
    'inventory.reservation_lines': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['order_line_id', 'state', 'state_changed_at', 'stock_item_id'],
    },
    'inventory.rate_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'inventory.offer_purchase_limits': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['max_per_customer', 'version'],
    },
    // Cart (speed mode): a cart is deleted only by the purge job (cart.purge-inactive, hourly; an
    // expired guest cart is also ignored at read time; a merged one is kept so a replay is
    // recognised); its owner columns and status change on a merge, and its order mark is set when
    // a paid order clears lines and cleared by the next change (personalization 1c). A line is
    // deleted on remove and by the cascade of the purge; only its quantity, price-at-add and add
    // instant change.
    'cart.carts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'account_id',
        'guest_token_hash',
        'last_changed_at',
        'merged_at',
        'merged_into_cart_id',
        'ordered_at',
        'status',
        'version',
      ],
    },
    'cart.cart_lines': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['added_at', 'price_at_add_amount', 'price_at_add_currency', 'quantity'],
    },
    'cart.rate_counters': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['count', 'window_started_at'],
    },
    // The shared store of saved filters of every super list (super list phase 0): the same rules,
    // one table. The old catalog and ordering tables were dropped by 20261118150000.
    'lists.saved_filters': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['name', 'position', 'updated_at', 'visibility'],
    },
    // The column choice of a user per list (super list B0-2): a personal preference the
    // application writes and deletes; only the columns and the update time change.
    'lists.column_preferences': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['columns', 'updated_at'],
    },
    // Saved for later: saved again moves the item to the top; removed, moved to the cart or
    // purged a year after it was last saved.
    'cart.saved_items': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: ['saved_at'] },
    // Ordering (Phase 5 package 1): no row is ever deleted. Seller orders and lines are written
    // once; an order's state, payment state, Stripe ids, times and version change. Ship-to
    // retention (owner decision 2026-11-15): the daily purge clears the sealed ship-to (to null).
    'ordering.orders': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cancel_reason',
        'cancelled_at',
        'confirmed_at',
        'credit_finish_at',
        'credit_finish_attempts',
        'next_accept_by',
        'oldest_pickup_ready_at',
        'payment_claimed_at',
        'payment_state',
        'ship_to_ciphertext',
        'status',
        'stripe_payment_intent_id',
        'stripe_session_id',
        'version',
      ],
    },
    // Phase 5 package 4: a seller order's fulfilment steps (to-ship, shipped, delivered) change
    // the fulfilment columns only; the amounts never change. The buyer-first flags (dashboards v2)
    // are written once, by the unit that confirms the payment. An admin's cancellation stamps
    // cancelled_at, and the worker stock_released_at once inventory released the lines (BUG-017).
    // A seller's rejection or a buyer's cancel stamps it too, with cancel_kind and reject_reason
    // (seller accept flow, phase 1). The late-acceptance target is written at payment (phase 2). The
    // ready and collect deadlines are written with the acceptance and the ready mark (ADR-0064).
    'ordering.seller_orders': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'accept_by',
        'accept_reminded_at',
        'accept_target_at',
        'accepted_at',
        'auto_cancel_applies',
        'buyer_first_order',
        'buyer_first_with_seller',
        'cancel_kind',
        'cancelled_at',
        'carrier',
        'collect_deadline_at',
        'courier_booked_at',
        'delivered_at',
        'delivery_attention',
        'fallback_over_cap_at',
        'fulfilment',
        'inventory_recorded_at',
        'ledger_attempts',
        'ledger_state',
        'paid_at',
        'ready_at',
        'ready_deadline_at',
        'refunded_amount',
        'refunded_credit_amount',
        'refunded_in_full',
        'reject_reason',
        'shipped_at',
        'stock_released_at',
        'tracking_ref',
      ],
    },
    // Commission-payouts (Phase 5 package 5): the sellers' own rates of before they had dates, history
    // only (ADR-0077); the ledger is insert-only (a trigger also refuses UPDATE, DELETE and TRUNCATE
    // for every role).
    'commission_payouts.seller_commission_rates': { table: ['SELECT'], columnUpdate: [] },
    'commission_payouts.ledger_entries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The Market's dated commission values (ADR-0077): a version is only ever cancelled.
    'commission_payouts.market_commission_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'cancelled_at', 'cancelled_by'],
    },
    // Its start is recorded once and stays.
    'commission_payouts.market_commission_starts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Marketing 3.6: a commission reward is given once and cancelled once (triggers), its counter
    // moves with the movements, which are insert-only; a source closes and a hold settles once.
    'commission_payouts.commission_reward_sources': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['close_reason', 'closed_at', 'version'],
    },
    'commission_payouts.commission_rewards': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancelled_at', 'taken_minor'],
    },
    'commission_payouts.commission_reward_holds': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['settled_at', 'status', 'version'],
    },
    'commission_payouts.commission_reward_entries': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Marketing 3.6: the goods of a refund Mondapac paid for; insert-only, like the ledger.
    'commission_payouts.platform_borne_refunds': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Package 6b: the inbox is appended to; the payout terms overrides of a
    // seller are history, copied to seller_setting_versions; an eligibility anchor is written once (a trigger
    // refuses UPDATE and DELETE); a payout hold is inserted and released (a trigger allows only the
    // three release columns, once, and refuses DELETE).
    'commission_payouts.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.payout_terms_overrides': { table: ['SELECT'], columnUpdate: [] },
    // ADR-0077: a seller's own payout term or commission rate is a version, inserted and only ever
    // cancelled.
    'commission_payouts.seller_setting_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'cancelled_at', 'cancelled_by'],
    },
    'commission_payouts.seller_setting_starts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The commission difference of a category, the same.
    'commission_payouts.category_difference_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'cancelled_at', 'cancelled_by'],
    },
    'commission_payouts.category_difference_starts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // What an Offer pays by is taken out and written again; what a seller was told is only cancelled.
    'commission_payouts.offer_categories': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'commission_payouts.category_moves': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancelled_at', 'cancelled_told'],
    },
    'commission_payouts.eligibility_anchors': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.payout_holds': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['release_reason', 'released_at', 'released_by'],
    },
    // Package 8b: a dispute case is inserted and refreshed (its state columns only; a trigger keeps
    // the identity columns and the one-way flags), a decision is insert-only (a trigger refuses
    // more), and commission-payouts has its own outbox (the relay marks events published).
    'commission_payouts.dispute_cases': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'bucket',
        'closed',
        'closed_at',
        'evidence_due_by',
        'funds_reinstated',
        'funds_reinstated_at',
        'funds_withdrawn',
        'funds_withdrawn_at',
        'inquiry',
        'last_synced_version',
        'outcome',
        'reason',
        'status',
        'updated_at',
      ],
    },
    'commission_payouts.dispute_decisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.dispute_notes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.dispute_owners': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'changed_by', 'owner_account_id', 'version'],
    },
    'commission_payouts.dispute_reminders': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Package 6d: a payout is inserted and moves through its states (a guard trigger allows the
    // transitions of the state machine and nothing else); an item is inserted and released once; a
    // cursor is inserted and moved. No table of the payout run is ever deleted from.
    'commission_payouts.payouts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'abandoned_at',
        'above_limit_reason',
        'approved_at',
        'approved_by',
        'approved_transfer_minor',
        'instructing_at',
        'outcome_code',
        'state',
        'state_changed_at',
        'transfer_execution_id',
        'version',
      ],
    },
    'commission_payouts.payout_items': { table: ['INSERT', 'SELECT'], columnUpdate: ['freed_at'] },
    'commission_payouts.payout_funding_checks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'above_limit_count',
        'above_limit_minor',
        'above_limit_payout_id',
        'available_minor',
        'checked_at',
        'missing_minor',
        'needed_minor',
        'outcome',
        'pending_minor',
        'refused_at',
        'short_alerted_at',
        'unreadable_alerted_at',
        'waiting_count',
        'waiting_minor',
      ],
    },
    // The journal of payout money (accounting 1.2): added to and read only.
    'commission_payouts.payout_postings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Mondapac's commission invoices (tax 3.5): a document and its lines are added and read only; of a
    // task only its outcome moves, of a number series only the last number.
    'commission_payouts.commission_documents': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.commission_document_lines': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'commission_payouts.commission_document_sequences': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['last_number'],
    },
    'commission_payouts.commission_invoice_tasks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_attempt_at', 'state'],
    },
    'commission_payouts.commission_return_tasks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_attempt_at', 'state'],
    },
    // What a payout went through (accounting 1.6): triggers write it, the application reads it.
    'commission_payouts.payout_state_history': { table: ['SELECT'], columnUpdate: [] },
    // The nightly money check (accounting 1.3): a run is added; a difference is added, and of it
    // only when it was seen, or that it is gone, moves.
    'commission_payouts.money_check_runs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'commission_payouts.money_check_differences': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'close_reason',
        'closed_at',
        'closed_by',
        'gone_at',
        'last_day',
        'last_found_at',
      ],
    },
    'commission_payouts.payout_schedule_cursors': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'block_reason',
        'evaluated_at',
        'last_slot_at',
        'next_slot_at',
        'updated_at',
        'version',
        'zone',
      ],
    },
    // Wallet (customer wallet package 1): journals, their legs and a hold's lots are insert-only
    // (triggers refuse more for every role); the rest change only the columns named and are never
    // deleted (a trigger refuses DELETE and TRUNCATE for every role).
    'wallet.journals': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'wallet.postings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'wallet.hold_lots': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing 3.1a: what a return gave back of a captured hold, lot by lot: insert-only too.
    'wallet.hold_returns': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The settlement of a customer's credit as it was asked for: decided once, never deleted.
    'wallet.credit_settlement_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['decided_at', 'decided_by_account_id', 'decision_reason_code', 'status'],
    },
    // The settlement that was carried out: insert-only, like the journals.
    'wallet.credit_settlements': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'wallet.accounts': { table: ['INSERT', 'SELECT'], columnUpdate: ['status'] },
    'wallet.lots': { table: ['INSERT', 'SELECT'], columnUpdate: ['remaining_minor'] },
    'wallet.holds': { table: ['INSERT', 'SELECT'], columnUpdate: ['resolved_at', 'status'] },
    'wallet.balances': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['available_minor', 'held_minor', 'updated_at'],
    },
    'wallet.market_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['reason_code', 'status', 'updated_at', 'updated_by_account_id', 'version'],
    },
    // Commission and money settings PR 6: a version is written once, then approved, cancelled or announced.
    'wallet.limit_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'announced_at',
        'approved_at',
        'approved_by',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'starts_at',
      ],
    },
    'wallet.limit_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    // Admin credit (package 2a): a request is written once and decided once; a day row is
    // written once and then only locked. Neither is ever deleted (a trigger refuses it).
    'wallet.admin_credit_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_reason_code',
        'journal_id',
        'status',
      ],
    },
    'wallet.admin_credit_days': { table: ['INSERT', 'SELECT'], columnUpdate: ['locked_at'] },
    // Net revenue PR 1.2: the wallet's outbox (an admin credit was given), as every module's.
    'wallet.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Reviews (buyer reviews and ratings, package 1): the moderation log and the signals are
    // insert-only (triggers refuse more for every role); the rest change only the columns named
    // and are never deleted (a trigger refuses DELETE and TRUNCATE for every role).
    'reviews.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'reviews.moderation_actions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'reviews.review_signals': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'reviews.product_reviews': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'account_id',
        'anonymous',
        'body',
        'check_due_at',
        'created_at',
        'deleted_at',
        'edited_at',
        'helpful_count',
        'last_purchase_at',
        'last_seller_order_id',
        'locale',
        'offer_id',
        'published_at',
        'rating',
        'seller_id',
        'status',
        'tags',
        'title',
      ],
    },
    // Reviews v2 phase 3: a product's tag counts are deleted and written again by the rebuild.
    'reviews.tag_counts': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'reviews.seller_ratings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['account_id', 'seller_order_id', 'status'],
    },
    'reviews.review_replies': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['body', 'edited_at', 'status'],
    },
    'reviews.review_reports': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['reason_code', 'status'],
    },
    'reviews.rating_summaries': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'arrived_ok_answered',
        'arrived_ok_yes',
        'as_described_answered',
        'as_described_yes',
        'count',
        'histogram_1',
        'histogram_2',
        'histogram_3',
        'histogram_4',
        'histogram_5',
        'rated_seller_orders',
        'rebuilt_at',
        'satisfied_count',
        'sum',
      ],
    },
    // Settings (admin-editable Market settings, ADR-0026): a setting changes its value, version and
    // stamps (never its identity or scope); the history is read and appended to only.
    'settings.market_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['updated_at', 'updated_by_account_id', 'value', 'version'],
    },
    // Tax section PR 1.1: a proposal is written once and closed once (trigger); never deleted.
    'settings.tax_setting_proposals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['closed_at', 'closed_by_account_id', 'state'],
    },
    // ADR-0076: a version of a law and tax rule is written once and cancelled at most once (trigger).
    'settings.law_rule_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'cancelled_at', 'cancelled_by'],
    },
    // ADR-0076: a legal hold and its end are rows of their own, never changed (triggers).
    'settings.law_rule_holds': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // ADR-0076: what waits for a second admin is closed once, never changed otherwise (triggers).
    'settings.law_rule_proposals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['closed_at', 'closed_by', 'state'],
    },
    'settings.market_setting_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Reviews v2 phase 0 PR 1b, renamed by unified blocked words phase 2: a blocked word is added
    // and later removed (stamped), never deleted or changed otherwise (triggers refuse the rest).
    'settings.blocked_words': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['category_id', 'removed_at', 'removed_by_account_id'],
    },
    // Unified blocked words phase 2 and 3: the starter categories are seeded, an admin adds more and
    // changes a category (names, actions, archived on or off, version); never deleted (trigger).
    'settings.blocked_word_categories': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'archived_by_account_id',
        'assistant_action',
        'catalogue_action',
        'names',
        'reviews_action',
        'updated_at',
        'version',
      ],
    },
    // Unified blocked words phase 2: the list version only grows (trigger); never deleted.
    'settings.blocked_word_lists': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'version'],
    },
    // AI Gateway G6e2: settings' outbox (the in-house auto-rollback event), as every module's.
    'settings.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Package 5: a helpful vote is inserted and deleted by its voter (a trigger refuses UPDATE and
    // keeps `product_reviews.helpful_count` exact).
    'reviews.helpful_votes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Review photos (phase 6): a removal only marks the row `deleting`; the sweep job deletes the
    // row once both files are gone from the object store.
    'reviews.review_photos': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['deleting_at', 'status'],
    },
    // Saved reply texts (reviews v2 phase 7): a shop adds, renames and deletes its own.
    'reviews.reply_templates': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['body', 'name', 'updated_at'],
    },
    // Blog (blog package 1): a post changes its slug, status, pointers, schedule and stamps (never
    // its kind, owner or seller); a version's content and review stamps change while it is a draft
    // or is decided (a trigger refuses the rest); links and tags are rewritten with the draft; an
    // event's status changes at once; a redirect is removed when its post takes the slug back; a
    // category and its names are changed and deleted; a quota row is counted. Outbox as every module.
    // A post preview link is inserted and spent once (its time and picture key set); never
    // deleted (blog upgrade PR 4.5).
    'blog.post_previews': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['image_key_hash', 'images_until', 'redeemed_at'],
    },
    'blog.posts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'draft_version_id',
        'featured',
        'live_version_id',
        'paused_reason',
        'published_at',
        'quota_period',
        'row_version',
        'scheduled_at',
        'scheduled_by',
        'slug',
        'status',
        'unpublished_at',
        'updated_at',
        'updated_by',
      ],
    },
    'blog.post_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'author_display',
        'body',
        'category_id',
        'cover_alt',
        'cover_image_id',
        'decided_at',
        'decided_by',
        'decision',
        'decision_note',
        'excerpt',
        'published_at',
        'published_by',
        'self_approved',
        'seo_description',
        'seo_title',
        'state',
        'submitted_at',
        'submitted_by',
        'title',
        'updated_at',
      ],
    },
    'blog.post_events': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'address',
        'attendance',
        'ends_at',
        'event_status',
        'registration_url',
        'starts_at',
        'status_message',
        'time_zone',
        'venue_name',
      ],
    },
    'blog.post_links': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'blog.post_tags': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'blog.redirects': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Blog upgrade PR 1.1: a category also changes its slug, place, switch, cover, merge and
    // archive marks, and its page texts; an old slug is added and deleted, never changed.
    'blog.categories': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'cover_image_id',
        'merged_at',
        'merged_into_id',
        'parent_id',
        'position',
        'shown',
        'slug',
        'updated_at',
        'updated_by',
      ],
    },
    'blog.category_names': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['description', 'name', 'seo_description', 'seo_title'],
    },
    'blog.category_redirects': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'blog.tags': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'description',
        'hidden',
        'merged_at',
        'merged_into_id',
        'name',
        'slug',
        'updated_at',
        'updated_by',
      ],
    },
    'blog.tag_names': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['description', 'name'],
    },
    'blog.tag_redirects': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'blog.seller_quotas': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['updated_at', 'used'],
    },
    'blog.outbox': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_at'],
    },
    'blog.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Blog media upload: the picture library is insert-only.
    'blog.media': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'blog.media_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Promotions (package T1): a promotion changes only the columns named and is never deleted;
    // usage is insert-only; the target list and the zone thresholds may be deleted; the rest
    // change only the columns named (triggers refuse DELETE and TRUNCATE where it is not granted).
    'promotions.promotions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'budget_minor',
        'buy_qty',
        'cap_minor',
        'combinable',
        'ends_at',
        'flash_time_zone',
        'flash_unit_limit',
        'get_qty',
        'gift_product_id',
        'group_qty',
        'hours_from_minute',
        'hours_time_zone',
        'hours_until_minute',
        'hours_weekdays',
        'max_per_order_minor',
        'max_repeats_per_order',
        'max_total_uses',
        'max_uses_per_customer',
        'min_spend_minor',
        'name',
        'paused_by',
        'platform_split_bps',
        'prior_approved',
        'referee_reward_minor',
        'reward_amount_minor',
        'reward_bps',
        'reward_kind',
        'segment_kind',
        'segment_group_id',
        'segment_min_days',
        'special_campaign',
        'starts_at',
        'status',
        'test_mode',
        'updated_at',
      ],
    },
    'promotions.promotion_targets': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Package T2: the counters move with each redemption and its release.
    'promotions.promotion_usage': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'platform_share_minor',
        'seller_share_minor',
        'spent_minor',
        'updated_at',
        'uses_count',
      ],
    },
    // Phase 2: tiers and bundle items are replaced as a set. Generated codes are inserted; only
    // the counter of their uses moves, with a row per use that changes state only.
    'promotions.promotion_tiers': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'promotions.promotion_bundle_items': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'promotions.promotion_batch_codes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['uses'],
    },
    'promotions.promotion_code_uses': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['confirmed_at', 'released_at', 'status'],
    },
    // A code in a customer's account never changes and leaves with the account (a tied one stays: trigger).
    'promotions.promotion_saved_codes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing phase 1: a personal coupon is inserted and then only cancelled, once.
    'promotions.promotion_coupon_grants': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'cancelled_at', 'cancelled_by_account_id'],
    },
    // Marketing phase 1: an apology is inserted, decided once, and loses its note with the account.
    'promotions.promotion_apologies': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'coupon_id',
        'decided_at',
        'decided_by_account_id',
        'decline_reason',
        'note',
        'status',
      ],
    },
    'promotions.promotion_approvals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['decided_at', 'decided_by_account_id', 'status'],
    },
    // The gift coupons of the admins: the same life as an apology.
    'promotions.promotion_gift_coupons': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'coupon_id',
        'decided_at',
        'decided_by_account_id',
        'decline_reason',
        'note',
        'status',
      ],
    },
    'promotions.promotion_apology_locks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['locked_at'],
    },
    // Package T2: a redemption is inserted and then only changes state; it is never deleted.
    'promotions.redemptions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['confirmed_at', 'release_reason', 'released_at', 'status'],
    },
    // Marketing PR 0.8: what a discount took from each seller's part of the order, insert-only.
    'promotions.redemption_seller_shares': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Phase 3: a referral code is insert-only; a referral and a credit change state only and are
    // never deleted; the inbox of the delivery-credit handlers is appended to.
    'promotions.referral_codes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'promotions.referrals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'check_reasons',
        'checked_at',
        'cost_minor',
        'decided_at',
        'decided_by_account_id',
        'due_at',
        'held_at',
        'hold_reasons',
        'qualifying_order_id',
        'qualifying_seller_order_id',
        'reject_reason',
        'release_requested_at',
        'release_requested_by_account_id',
        'reopen_reason',
        'reopen_ticket_ref',
        'reopened_at',
        'reopened_by_account_id',
        'reopened_from',
        'status',
      ],
    },
    // Marketing PR 3.3: a published version of the referral reward never changes.
    'promotions.referral_terms': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'promotions.referral_points': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Customers phase 4c: a waiting cashback's amount is lowered and its wait ended or put back.
    'promotions.credit_issuances': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'amount_minor',
        'failure_code',
        'grant_after',
        'settled_at',
        'status',
        'wallet_journal_id',
      ],
    },
    // Customers phase 4c-2: a refund's clawback is settled once (status, what was taken, the
    // wallet journal, when) and never removed.
    'promotions.credit_clawbacks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['clawed_minor', 'settled_at', 'status', 'wallet_journal_id'],
    },
    // The dated limits an admin sets: a change is added, then approved or cancelled; a trigger holds
    // which step may change what. The other row serialises the writers of one Market.
    'promotions.limit_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    'promotions.limit_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'approved_by',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'starts_at',
      ],
    },
    'promotions.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Net revenue PR 1.2: promotions' outbox (a wallet credit changed), as every module's.
    'promotions.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Reporting (dashboards upgrade phase 3): facts written again from the owners' facades (the
    // keys and the first record time stay), sales entries replaced as a whole, rollups rewritten or
    // a seller day of the rollups replaced as a whole; the inbox is insert-only.
    'reporting.seller_orders': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'buyer_first_order',
        'buyer_first_with_seller',
        'cancelled_at',
        'cancelled_day',
        'delivered_at',
        'delivered_day',
        'delivery_method',
        'delivery_state',
        'goods_amount',
        'goods_tax_amount',
        'paid_at',
        'paid_day',
        'platform_status',
        'shipped_at',
        'shipped_day',
        'shipped_on_time',
        'shipping_amount',
        'shipping_tax_amount',
        'shipping_tax_recorded',
        'units',
        'updated_at',
      ],
    },
    'reporting.refunds': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'amount',
        'refund_day',
        'refunded_at',
        'shipping_amount',
        'shipping_tax_amount',
        'tax_amount',
        'updated_at',
      ],
    },
    // Seller sign-up 4.2: which sign-up a row is about and when it started stay.
    'reporting.seller_sign_ups': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'address_at',
        'approved_at',
        'business_at',
        'email_proven_at',
        'first_product_at',
        'first_sale_at',
        'seller_id',
        'store_at',
        'submitted_at',
        'updated_at',
      ],
    },
    // Tax section PR 2.1: which document and seller a row is about, and the zone of its day, stay.
    'reporting.seller_tax_facts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'occurred_at',
        'seller_day',
        'seller_status',
        'tax_amount',
        'tax_free_amount',
        'tax_recorded',
        'taxable_amount',
        'unrecorded_amount',
        'unregistered_amount',
        'updated_at',
      ],
    },
    'reporting.sales_entries': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.daily_seller_sales': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.daily_category_sales': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Dashboards v2, phase 1, PR 4: ledger facts are insert-only; the rollup is delete and insert.
    'reporting.ledger_entries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.daily_ledger': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Delivery cost report, PR 1.3: a delivery's identity, payment and method are written once; what
    // its owners may report differently later is written again.
    'reporting.delivery_costs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'booked_fleet',
        'booked_price_amount',
        'buyer_paid_amount',
        'cost_amount',
        'cost_status',
        'courier_estimate_amount',
        'courier_price_amount',
        'credited_by_mistake_amount',
        'delivery_state',
        'discount_amount',
        'disputed_amount',
        'disputed_charges',
        'fees_amount',
        'free_delivery_reason',
        'invoice_other_amount',
        'margin_amount',
        'price_amount',
        'price_source',
        'quote_amount',
        'quoted_fleet',
        'read_at',
        'refunded_amount',
        'result_amount',
        'stage',
      ],
    },
    // Delivery cost report, PR 3.3: an invoice's identity is written once; its open charges and how
    // far its deliveries were read again change.
    // Tax section PR 2.2: a Stripe fee is copied once and never changes.
    'reporting.fee_charges': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Accounting 3.2: a trigger decides which of these change when; a version never does.
    'reporting.month_end_packages': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'bytes',
        'digest',
        'failure',
        'figures',
        'finished_at',
        'object_key',
        'purged_at',
        'sha256',
        'state',
        'taken_at',
        'takes',
        'version',
      ],
    },
    'reporting.courier_invoices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'billed_amount',
        'billed_tax_amount',
        'read_at',
        'sync_after',
        'sync_failed_facts',
        'sync_finished_at',
        'sync_requested_at',
        'unplaced_amount',
        'unplaced_charges',
      ],
    },
    // Net revenue, PR 2.1: an order's id, currency and payment are written once; its parts and the
    // reads behind them change. A credit's key, kind, currency and day are written once.
    'reporting.order_net_revenue': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cashback_amount',
        'cashback_read_at',
        'cashback_state',
        'commission_amount',
        'commission_state',
        'courier_seller_orders',
        'delivery_result_amount',
        'delivery_state',
        'dispute_read_at',
        'dispute_state',
        'fee_amount',
        'fee_read_at',
        'fee_state',
        'fees_complete',
        'gmv_amount',
        'goods_read_at',
        'goods_state',
        'ledger_commission_amount',
        'lost_dispute_amount',
        'net_amount',
        'platform_discount_amount',
        'platform_refund_amount',
        'seller_order_ids',
        'status',
        'updated_at',
      ],
    },
    'reporting.platform_credits': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['amount', 'read_at', 'taken_back_amount'],
    },
    // Dashboards v2, phase 2: a seller's own monthly goal, changed in place, never deleted.
    'reporting.seller_monthly_goals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['amount', 'currency', 'updated_at', 'version'],
    },
    // Dashboards v2, phase 2: the shopping funnel of a Market day is written once by the nightly
    // snapshot and never changed (a customer's later opt-out never needs to touch it).
    'reporting.daily_engagement': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Dashboards v2, phase 2: the zero-result searches of a Market day (texts at least ten
    // customers searched, with counts) and the day they were written, once, never changed.
    'reporting.search_snapshot_days': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'reporting.daily_zero_result_searches': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Dashboards v2, phase 2: a Market day's abandoned carts are written once by the nightly
    // snapshot and never changed.
    'reporting.daily_abandoned_carts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing plan PR 0.8: what a discount took off a seller order is written once; only what a
    // cancellation or a refund gave back later changes.
    'reporting.discount_uses': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['read_at', 'released', 'returned_platform_share', 'returned_seller_share'],
    },
    // The backfill's cursor: its Market, kind, window end and start time stay.
    'reporting.backfill_progress': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['after', 'failed_facts', 'finished_at', 'pages', 'updated_at'],
    },
    'promotions.co_funding_opt_ins': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['decided_by_account_id', 'opted_in_at', 'withdrawn_at'],
    },
    'promotions.promotion_reviews': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'opened_at',
        'reason',
        'rejection_note',
        'rejection_reason',
        'status',
      ],
    },
    'promotions.first_order_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'amount_minor',
        'cap_minor',
        'enabled',
        'kind',
        'min_spend_minor',
        'monthly_budget_minor',
        'percent_bps',
        'updated_at',
        'updated_by_account_id',
      ],
    },
    'promotions.free_shipping_modes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'default_threshold_minor',
        'enabled',
        'mode',
        'seller_default_minor',
        'updated_at',
        'updated_by_account_id',
        'version',
      ],
    },
    'promotions.free_shipping_thresholds': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['threshold_minor', 'updated_at', 'updated_by_account_id'],
    },
    'promotions.seller_free_shipping_thresholds': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['threshold_minor', 'updated_at', 'updated_by_account_id'],
    },
    'promotions.market_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['status', 'updated_at', 'updated_by_account_id'],
    },
    // Storefront: a page is created and changed (never its kind, key or template); a
    // version's content and state change; a redirect is removed when its page takes the old slug
    // back. A page never published is deleted with its versions, schedules and preview links;
    // triggers keep a system page, a published version and an active schedule (page delete).
    'storefront.pages': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'archived_redirect',
        'ends_at',
        'linked_id',
        'linked_type',
        'seo',
        'slug',
        'starts_at',
        'title',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.page_versions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'edited_by',
        'layout',
        'layout_revision',
        'name',
        'placements',
        'published_at',
        'published_by',
        'settings',
        'state',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.redirects': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // A page schedule is inserted with its frozen content, then only its state and run result
    // change (page editor PR 4.1); deleted only with its page.
    'storefront.page_schedules': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'finished_at',
        'outcome',
        'outcome_code',
        'previous_settings',
        'previous_version_id',
        'published_version_id',
        'ran_at',
        'state',
        'updated_at',
        'updated_by',
      ],
    },
    // A page preview link is inserted and spent once (its time set, PR 1.1); deleted only with its page.
    'storefront.page_previews': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['redeemed_at'],
    },
    // A popup preview link is inserted, spent once (its time set, its unsaved content cleared) and
    // deleted by the hourly job once expired (popup upgrade PR 2.3).
    'storefront.popup_previews': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['content', 'redeemed_at'],
    },
    // A saved page layout is saved and may be deleted; it is never changed (PR 3.1).
    'storefront.page_layouts': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Storefront slides: a slide is created and changed (never its kind) and never deleted; a
    // version is insert-only except its approval stamp; the placement projection is rebuilt
    // (inserted and deleted); a position lock is created and touched.
    'storefront.slides': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'draft_version_id',
        'ends_at',
        'internal_name',
        'live_version_id',
        'pinned',
        'row_version',
        'sponsored',
        'starts_at',
        'state',
        'submitted_version_id',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.slide_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['approved_at', 'approved_by'],
    },
    // The reorder of live slides rewrites only the sort order of a projection row, and replaces
    // the saved order of a placement (deleted and inserted).
    'storefront.slide_placements': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['sort_order'],
    },
    // Promotional popups: insert-only versions with a one-time approval stamp; the popup row moves
    // through its lifecycle (nothing is deleted).
    'storefront.popups': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'draft_version_id',
        'ends_at',
        'internal_name',
        'live_version_id',
        'priority',
        'row_version',
        'starts_at',
        'state',
        'submitted_by',
        'submitted_version_id',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.popup_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['approved_at', 'approved_by'],
    },
    // Showcases (design v5): a showcase moves through its lifecycle and is never deleted; its one
    // draft version changes in place until it is published (a trigger then refuses every change);
    // a draft's item rows are replaced (deleted and inserted); the page placement projection is
    // rewritten with each page change.
    // Showcases phase 1: the health rows of search's 15-minute job, replaced as a set.
    'storefront.showcase_health': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.showcases': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'draft_version_id',
        'ends_at',
        'internal_name',
        'live_version_id',
        'published_at',
        // Showcases phase 5: the weekly recurrence, set with the window.
        'recurrence',
        'row_version',
        'starts_at',
        'state',
        'state_counter',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.showcase_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'config',
        'layout',
        'published_at',
        'published_by',
        'source_kind',
        'updated_at',
        'updated_by',
      ],
    },
    'storefront.showcase_version_items': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'storefront.showcase_placements': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // File storage pilot F9: a slide image and its renditions are inserted once and never changed.
    'storefront.slide_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // SEO settings (S1): insert-only versions, and the module's outbox.
    'storefront.seo_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'storefront.slide_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Storefront settings, Logo tab: pictures, their renditions and the settings versions are insert-only.
    'storefront.site_logo_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.site_logo_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.site_logo_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Storefront settings, Appearance tab: the look versions are insert-only.
    'storefront.appearance_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // CMS › Footer (footer management phase 1): the footer versions are insert-only.
    'storefront.footer_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Content › Popups › Settings (popup upgrade PR 2.4): the settings' versions are insert-only.
    'storefront.popup_settings_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Settings › Storefront › Site search: the settings' versions are insert-only.
    'storefront.search_settings_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // CMS › Menus (PR 2.1): the versions of the left menu and the Browse menu are insert-only.
    'storefront.site_menu_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // CMS › Mega menus (phase 1): a menu is renamed, moved to its next version and archived, never
    // deleted; its versions are insert-only.
    'storefront.mega_menus': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'name',
        'published_version',
        'updated_at',
        'updated_by',
        'version',
      ],
    },
    'storefront.mega_menu_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Mega menu settings (PR 1.2): one row per Market, changed in place; a page's menu is removed or
    // replaced whole.
    'storefront.mega_menu_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['default_menu_id', 'enabled', 'updated_at', 'updated_by', 'version'],
    },
    'storefront.mega_menu_assignments': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // CMS › Sliders (phase 1): a slider is renamed, moved to its next version, submitted, paused and
    // archived, never deleted; its versions and their pictures are insert-only; a slide's switch is a
    // row that is there or not.
    'storefront.sliders': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'archived_at',
        'name',
        'paused_at',
        'published_version',
        'row_version',
        'submitted_at',
        'submitted_by',
        'submitted_version',
        'updated_at',
        'updated_by',
        'version',
      ],
    },
    'storefront.slider_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slider_slide_states': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slider_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slider_placements': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slider_moves': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Brands upgrade PR 2.2: the merges the content follows, and the places it changed.
    'storefront.brand_reference_merges': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['undone_at'],
    },
    'storefront.brand_reference_places': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'storefront.slider_health': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['alert_count', 'checked_at', 'rung_keys'],
    },
    // SEO tab phase 1: share image, site icon files and the icon choice, all insert-only.
    'storefront.seo_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.seo_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.site_icon_choices': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slide_saved_orders': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'storefront.slide_position_locks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['touched_at'],
    },
    // Tax: an adviser's answer is prepared, recorded or removed, and ends; its letter is only emptied.
    'tax.adviser_answers': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'ended_at',
        'ended_by',
        'record_reason',
        'recorded_at',
        'recorded_by',
        'status',
        'version',
        'withdraw_reason',
      ],
    },
    'tax.adviser_letters': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: ['purged_at'] },
    // Tax: a period of Mondapac's own registration is inserted or removed as a draft, recorded and ended.
    'tax.own_registrations': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'ended_at',
        'ended_by',
        'record_reason',
        'recorded_at',
        'recorded_by',
        'status',
        'version',
        'withdraw_reason',
      ],
    },
    // Tax: the row an admin's write locks first, so the changes of one Market's versions serialise.
    'tax.rate_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    // Tax: a rate version is inserted, changed or removed as a draft, scheduled and cancelled; a
    // trigger holds which step may change what. `active`, `config` and `kind` go with the columns of
    // the release before (FE-20261225-tax-rates-drop-old-columns).
    'tax.tax_strategies': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'active',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'category_rates_bps',
        'commission_rate_bps',
        'config',
        'default_rate_bps',
        'delivery_rate_bps',
        'kind',
        'name',
        'schedule_reason',
        'scheduled_at',
        'scheduled_by',
        'starts_at',
        'starts_now',
        'status',
        'updated_at',
        'updated_by',
        'version',
      ],
    },
    // Customers (package 1): a customer adds, changes (sealed content, default flag) and removes
    // their own delivery addresses.
    'customers.addresses': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['content_ciphertext', 'is_default', 'updated_at'],
    },
    // Diet and allergen DA5: a buyer saves (sealed content and consent) and removes their own food
    // preferences, only with consent; the erasure removes them with the account.
    'customers.food_preferences': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'consent_source',
        'consent_version',
        'consented_at',
        'content_ciphertext',
        'updated_at',
      ],
    },
    // Customers (package 5a): the account deletion setting is insert-only versions (the reason is
    // part of the audit evidence); the outbox is immutable to the application except the relay's
    // published_at.
    'customers.account_deletion_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Package 5b: a deletion request is inserted and moved on (only the state columns: status, the
    // job's claim and the closing columns, plus, in package 5c, the admin cancel's id and the redaction (reason, redacted_at)), never deleted.
    'customers.account_deletion_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cancel_reason',
        'cancelled_at',
        'cancelled_by_admin_id',
        'claimed_at',
        'completed_at',
        'reason',
        'redacted_at',
        'status',
      ],
    },
    // Customers phase 1 (package B1): the read models are written, replaced and removed (account
    // erasure) by the application; no column is restricted.
    'customers.saved_filters': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['name', 'updated_at', 'visibility'],
    },
    'customers.customer_directory': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'customers.customer_stats': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'customers.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // The inbox of the read model subscribers: appended to only (DELETE with the prune job).
    'customers.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Phase 2a: groups are never deleted (a promotion may name one); members are added and
    // removed; notes and timeline rows are written once and go only with the customer's erasure.
    'customers.customer_groups': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['archived_at', 'description', 'name', 'rule', 'updated_at', 'version'],
    },
    'customers.customer_group_members': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing plan PR 5.2: the order facts of the rule-based groups are deleted and inserted by
    // the sync, never updated; the erasure cascades from the directory row.
    'customers.customer_group_rules': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'customers.customer_recent_orders': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'customers.customer_order_marks': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'customers.customer_notes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'customers.customer_timeline': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Customers phase 3: the per-seller customers are replaced by the sync and removed when the
    // relation ends (the erasure cascades from the directory row); no column is restricted.
    'customers.seller_customers': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // Customers phase 4a: a seller's invite link is only revoked; an attribution is decided (status,
    // reason, who, when, version) and never removed by the API.
    'customers.seller_invite_links': { table: ['INSERT', 'SELECT'], columnUpdate: ['revoked_at'] },
    'customers.seller_attributions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['decided_at', 'decided_by_account_id', 'reject_reason', 'status', 'version'],
    },
    // Languages (ADR-0057, build phase 3): a Market language changes state and version, and only a
    // Draft never published is deleted (trigger); its history and the outbox are insert-only.
    'languages.market_languages': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'first_published_at',
        'state',
        'updated_at',
        'updated_by_account_id',
        'updated_by_order',
        'version',
      ],
    },
    'languages.market_language_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'languages.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Languages translation store (build phase 5): keys and the synced release change in place, a
    // translation changes text, status and approver but is never deleted, its revisions are
    // insert-only, and the catalogue version moves.
    'languages.translation_keys': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'area',
        'claim_word',
        'code_english',
        'code_fingerprint',
        'edited',
        'english',
        'fingerprint',
        'last_release',
        'state',
        'updated_at',
      ],
    },
    'languages.translation_release': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'claims_release',
        'manifest_hash',
        'older_saves',
        'release',
        'synced_at',
        'syncing_release',
      ],
    },
    'languages.translations': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'ai_doubts',
        'ai_model',
        'ai_note',
        'ai_run',
        'approved_by_account_id',
        'approved_by_order',
        'author_account_id',
        'author_kind',
        'english_fingerprint',
        'needs_human_review',
        'sensitive',
        'status',
        'text',
        'updated_at',
        'version',
      ],
    },
    'languages.translation_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The last revision of a mail's text that its keys follow (email texts plan PR 1.3).
    'languages.mail_text_syncs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['in_force', 'revision', 'synced_at'],
    },
    'languages.catalogue_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['bumped_at', 'pending', 'version'],
    },
    // Languages staff preview (build phase 8): a preview is inserted, redeemed once (cookie hash and
    // time) and ended; never deleted by the API.
    'languages.preview_sessions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cookie_hash', 'ended_at', 'redeemed_at'],
    },
    'languages.panel_catalogue_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['bumped_at', 'pending', 'version'],
    },
    // The panels' languages (ADR-0068): a panel language changes state, version and its "pages seen"
    // tick, and only a Draft never published is deleted (trigger); a translator's scope is replaced as
    // a whole or taken away.
    'languages.panel_languages': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'first_published_at',
        'pages_seen_at',
        'pages_seen_by_account_id',
        'pages_seen_release_check',
        'state',
        'updated_at',
        'updated_by_account_id',
        'updated_by_order',
        'version',
      ],
    },
    'languages.translator_scopes': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['languages', 'surfaces', 'updated_at', 'updated_by_account_id', 'version'],
    },
    // Languages publish gate (build phase 10): lawyer sign-offs of legal pages and the native
    // reviewer's sign-off are insert-only.
    'languages.legal_sign_offs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'languages.site_legal_sign_offs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'languages.native_reviews': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'languages.fixed_text_flags': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Memberships M1 (seller assistant build phase M): a plan's entitlement and a seller's plan
    // change in place and are never deleted; an override is only ended early, never deleted.
    'memberships.plan_entitlements': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['updated_at', 'updated_by_account_id', 'value', 'version'],
    },
    'memberships.seller_plans': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'changed_by_account_id', 'plan_code', 'reason', 'version'],
    },
    'memberships.overrides': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['ended_at', 'ended_by_account_id', 'version'],
    },
    // The plan builder (ADR-0063): a program and a plan are added, `plans.version` is the publish
    // lock, a draft's content is saved in place and its offers are replaced; a publish writes the
    // state, the number and who and why. A published version and its offers never change (triggers).
    'memberships.programs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['status', 'updated_at', 'updated_by_account_id', 'version'],
    },
    'memberships.plans': { table: ['INSERT', 'SELECT'], columnUpdate: ['version'] },
    'memberships.plan_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'applies_to_members',
        'audience',
        'based_on_number',
        'benefits',
        'entry_conditions',
        'life_cycle',
        'number',
        'presentation',
        'published_at',
        'published_by_account_id',
        'reason',
        'revision',
        'state',
        'stay_conditions',
        'updated_at',
        'updated_by_account_id',
      ],
    },
    // Publishing (build PR 0.4): a schedule is made once and only moves on; it is never deleted.
    'memberships.plan_schedules': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'outcome',
        'published_number',
        'state',
        'updated_at',
        'updated_by_account_id',
        'version',
      ],
    },
    'memberships.plan_offers': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Members (build PR 0.2): of a way in only its end is written, the member row is overwritten by
    // each evaluation, a plan change is kept as written. DELETE is for a buyer's account erasure.
    'memberships.member_sources': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['ended_at', 'ended_reason'],
    },
    'memberships.members': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'evaluated_at',
        'pause_reason',
        'paused_at',
        'paused_by_account_id',
        'plan_id',
        'plan_since',
        'review_at',
        'source_kind',
        'spend_days',
        'spend_minor',
        'spend_orders',
        'until',
        'version',
      ],
    },
    // The Members list (build PR 1.2): an admin's day only counts up, of a bulk move only its undo is
    // written, and an item goes with the buyer's account.
    'memberships.grant_days': { table: ['INSERT', 'SELECT'], columnUpdate: ['members'] },
    'memberships.member_moves': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['undone_at', 'undone_by_account_id'],
    },
    'memberships.member_move_items': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'memberships.member_changes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer club order counting: only the refunded amounts of a counted order change, and its rows
    // are deleted with the buyer's account; the place of the daily compare is overwritten.
    'memberships.club_counted_orders': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['refund_kept_minor', 'refunded_goods_minor', 'updated_at'],
    },
    'memberships.club_counting_sweeps': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'after_delivered_at',
        'after_seller_order_id',
        'finished_at',
        'started_at',
        'window_from',
        'window_to',
      ],
    },
    // Agents B1 part 3a: a join code is written once; only its attempt count, reservation,
    // redemption and closing change, and it is never deleted.
    'agents.join_codes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'closed_at',
        'failed_attempts',
        'redeemed_account_id',
        'redeemed_at',
        'reserved_account_id',
        'reserved_until',
        'revoked_at',
        'revoked_by',
      ],
    },
    // Agents B1 part 3b: an agent row is written at the join; its account, code and creation
    // never change and it is never deleted. agents' outbox as every module's.
    'agents.agents': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'display_name',
        'erased_at',
        'hmac_key_id',
        'identifier_hmac',
        'identifier_scheme',
        'identifier_sealed',
        'tax_registered',
        'time_zone',
        'updated_at',
        'version',
      ],
    },
    // marketing (marketing plan PR 4.1): a campaign's Market, currency, creator and creation time
    // never change; a link is added or removed; confirmed occasion dates are only corrected.
    'marketing.campaigns': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'budget_level',
        'budget_minor',
        'ends_at',
        'goal',
        'kind',
        'name',
        'occasion_key',
        'occasion_year',
        'spent_checked_at',
        'spent_minor',
        'spent_unlinked_minor',
        'starts_at',
        'status',
        'updated_at',
        'version',
        'zones',
      ],
    },
    // Marketing PR 3.2: a source is written once.
    'marketing.account_sources': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'marketing.seller_sources': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing PR 3.5: published terms and a drawn invite code never change; a referral keeps its
    // two shops, link, terms and joining time.
    // Marketing PR 6.1: versions, decisions and entries are append-only; nothing is ever deleted.
    'loyalty.program_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.program_cancellations': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.program_names': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.order_decisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.point_entries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.accounts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'active_at',
        'available',
        'closed_at',
        'ended_at',
        'ended_points',
        'ends_at',
        'last_seq',
        'pending',
      ],
    },
    'loyalty.order_points': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['check_at', 'reversed', 'settled_at', 'state'],
    },
    // Marketing PR 6.3: what was promised never changes; a stop or a start is a new row.
    'loyalty.redemptions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'check_at',
        'made_id',
        'refusal',
        'sent_at',
        'settled_at',
        'state',
      ],
    },
    'loyalty.activity_awards': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['settled_at', 'state'],
    },
    'loyalty.activity_months': { table: ['INSERT', 'SELECT'], columnUpdate: ['given'] },
    'loyalty.point_corrections': { table: ['INSERT', 'SELECT'], columnUpdate: ['note'] },
    'loyalty.correction_months': { table: ['INSERT', 'SELECT'], columnUpdate: ['points'] },
    'loyalty.liability_alerts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.redemption_switches': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing PR 6.8: prices, terms and charges are append-only; a charge is only marked as posted.
    'loyalty.shop_prices': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.shop_terms': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'loyalty.shop_points': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['reversed', 'settled_at', 'state'],
    },
    'loyalty.shop_charges': { table: ['INSERT', 'SELECT'], columnUpdate: ['posted_at'] },
    'loyalty.limit_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    'loyalty.limit_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'approved_by',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'starts_at',
      ],
    },
    'loyalty.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'marketing.seller_referral_terms': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'marketing.seller_referral_links': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['revoked_at'],
    },
    'marketing.seller_referrals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'counted_at',
        'counted_minor',
        'decided_at',
        'decided_by_account_id',
        'early_rate_at',
        'giving_since',
        'goal_ends_at',
        'goal_reached_at',
        'hold_reasons',
        'identity_holds',
        'referrer_reward_slot',
        'referrer_reward_year',
        'reject_reason',
        'reward_state',
        'status',
        'version',
      ],
    },
    'marketing.campaign_contents': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'marketing.campaign_promotions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['spent_from_minor', 'spent_minor'],
    },
    // Marketing plan PR 4.3: a link's address and a partner's promotion never change, opens are only
    // added to, and where an order came from is written once.
    'marketing.campaign_links': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['active', 'label', 'path', 'updated_at', 'version'],
    },
    'marketing.campaign_link_days': { table: ['INSERT', 'SELECT'], columnUpdate: ['opens'] },
    'marketing.campaign_partners': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['name', 'updated_at', 'version'],
    },
    // Marketing PR 5.3: an email stays in its campaign; of a recipient only the state changes.
    'marketing.campaign_emails': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'approved_by_account_id',
        'audience_limit',
        'content_version',
        'counted_at',
        'counted_audience',
        'counted_content_version',
        'counted_group_version',
        'counted_mode',
        'cursor_account_id',
        'finished_at',
        'group_id',
        'halt_reason',
        'kind',
        'last_edited_by_account_id',
        'link_id',
        'next_work_at',
        'progress_at',
        'results',
        'sample_at',
        'sample_content_version',
        'sample_link_path',
        'scheduled_by_account_id',
        'send_at',
        'send_by',
        'started_at',
        'status',
        'texts',
        'updated_at',
        'version',
      ],
    },
    'marketing.campaign_email_recipients': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['state'],
    },
    'marketing.order_sources': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'marketing.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // A removed occasion keeps its row, so nothing deletes one.
    'marketing.occasions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'categories',
        'lead_weeks',
        'name',
        'over_by',
        'removed_at',
        'shown',
        'suggested_text',
        'updated_at',
        'usually',
        'version',
      ],
    },
    'marketing.occasion_dates': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['confirmed_at', 'confirmed_by_account_id', 'ends_on', 'starts_on'],
    },
    'agents.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Legal (personalization 1b): the current marketing consent changes (granted, source, time)
    // and is never removed by the API; its history is append-only.
    'legal.marketing_consents': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'granted', 'kinds', 'source', 'wording'],
    },
    'legal.marketing_consent_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // The mark without which no acceptance is deleted (seller sign-up PR 0.6b).
    'legal.purged_sellers': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Seller sign-up journey PR 0.5a: a seller's acceptances (no update for any role, reject_mutation
    // triggers; DELETE only for a marked seller).
    'legal.seller_acceptances': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // The Terms of use a customer accepted: appended and read, never changed (triggers).
    'legal.buyer_terms_acceptances': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Customers phase 2b, part 4: legal's outbox (consent changed), as every module's outbox.
    'legal.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Engagement (personalization 1a): behaviour events are inserted and deleted (retention purge,
    // switch off, account deletion), never changed; the switch changes and goes with the account.
    'engagement.behaviour_events': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Customers phase 3: a store follow is inserted and deleted (unfollow, erasure), never changed;
    // engagement's outbox carries the follow events.
    'engagement.store_follows': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'engagement.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'engagement.personalization_settings': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'enabled'],
    },
    // The dated limits an admin sets: a change is added, then approved or cancelled; a trigger holds
    // which step may change what. The other row serialises the writers of one Market.
    'shipping.limit_locks': { table: ['INSERT', 'SELECT'], columnUpdate: ['touched_at'] },
    'shipping.limit_versions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_at',
        'approved_by',
        'cancel_reason',
        'cancelled_at',
        'cancelled_by',
        'starts_at',
      ],
    },
    // Delivery models, package 5: a quote is written once and the buyer's expired ones removed;
    // a fee a fleet charged the platform is written once; a fallback booking is written once.
    'shipping.delivery_quotes': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'shipping.fleet_fees': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'shipping.delivery_fallbacks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'booked_fleet',
        'booked_price',
        'cap_minor',
        'difference',
        'over_cap',
        'recorded_at',
      ],
    },
    // Engagement (personalization 1d-3): a block count is inserted by its first event of the day,
    // then only its counters and time change (the upsert); the retention purge deletes it.
    'engagement.block_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['clicks', 'impressions', 'updated_at'],
    },
    // Engagement (showcases phase 5): the same kind of daily count per showcase.
    'engagement.showcase_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['cart_adds', 'clicks', 'fallback_impressions', 'impressions', 'updated_at'],
    },
    // Engagement (slider PR 4.1): the same kind of daily count per slide of a slider and screen class.
    'engagement.slider_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['clicks', 'impressions', 'updated_at'],
    },
    // Engagement (popup upgrade PR 2.1): the same kind of daily count per popup and screen class.
    'engagement.popup_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['closed', 'shown', 'updated_at', 'used'],
    },
    // Shipping, the real-time carrier (SHP-02/03): a booking is stored once the carrier confirms
    // it and only its progress moves; a carrier webhook event is taken once by its id; shipping
    // writes `shipping.carrier-delivery-progressed.v1` and ordering records each one it handled.
    // Courier invoices: only what the decisions, Confirm and Void change; a layout is written over.
    'shipping.courier_invoices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'confirmed_at',
        'confirmed_by',
        'gst_entered_at',
        'gst_entered_by',
        'gst_entered_minor',
        'gst_entered_reason',
        'status',
        'undecided_count',
        'updated_at',
        'updated_by',
        'version',
        'void_reason',
        'voided_at',
        'voided_by',
      ],
    },
    'shipping.courier_invoice_lines': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'counts',
        'decided_at',
        'decided_by',
        'decision',
        'file_kind',
        'kind',
        'result',
      ],
    },
    'shipping.courier_invoice_layouts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['mapping', 'updated_at', 'updated_by'],
    },
    'shipping.carrier_bookings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'carrier_status',
        'carrier_status_at',
        // The charged quote is written once, with the booking.
        'charges_over_cap_at',
        'charges_recorded_at',
        'delayed_at',
        'delivered_at',
        'due_at',
        'estimated_arrival_at',
        'late_minutes',
        'picked_up_at',
        'pod_recorded_at',
        'polled_at',
        'progress',
        'proof_attempt',
        'proof_method',
        'proof_temperature_c',
        'superseded_at',
        'updated_at',
        'version',
      ],
    },
    // What a fleet says it charged: written once; only how far its own list was read moves on.
    'shipping.carrier_charges': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'shipping.carrier_charge_cursors': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['read_until', 'updated_at'],
    },
    'shipping.carrier_events': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Delivery models, package 3 (the fleet router): selection models are created and edited,
    // never deleted; one active-model row per Market and method and one reliability score per
    // fleet are written once and changed; a booking attempt is written, moved and removed.
    'shipping.fleet_selection_models': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['kind', 'name', 'rule', 'updated_at', 'updated_by', 'version'],
    },
    'shipping.fleet_selection_assignments': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['model_id', 'updated_at', 'updated_by'],
    },
    // Settings S4: the version of the fleet-selection page, one row per Market, raised on each save.
    'shipping.fleet_selection_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['updated_at', 'updated_by', 'version'],
    },
    'shipping.fleet_reliability': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['score', 'updated_at', 'updated_by'],
    },
    // Delivery models, package 4: the Market's delivery settings and the methods taken away from a
    // seller are written once and changed; never deleted.
    'shipping.delivery_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'instant_enabled',
        'margin_basis_points',
        'margin_fixed_minor',
        'margin_kind',
        'pickup_enabled',
        'ready_prep_minutes',
        'rounding_step_minor',
        'same_day_cutoff_minutes',
        'same_day_enabled',
        'scheduled_days_ahead',
        'scheduled_enabled',
        'scheduled_window_minutes',
        'updated_at',
        'updated_by',
        'version',
      ],
    },
    'shipping.seller_delivery_methods': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['unsupported', 'updated_at', 'updated_by'],
    },
    'shipping.fleet_booking_attempts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['attempted_at', 'fleet'],
    },
    'shipping.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Delivery models, package 2: the pickup code of a seller order handed over in person. A code is
    // created, counted against (failures, lock) and replaced; never deleted.
    'ordering.pickup_codes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['code_hash', 'code_sealed', 'failed_attempts', 'issued_at', 'locked_at'],
    },
    'ordering.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Phase 6 package 1: the order emails. Ordering writes `ordering.order-paid.v1` (the relay marks
    // it published); notifications records each event it handled, once per handler.
    'notifications.buyer_order_mails': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'notifications.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Email texts PR 0.2 (ADR-0075): the module's own events; the edited texts, whose mail and state
    // never change and whose row is never deleted; and their append-only history.
    'notifications.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'notifications.mail_texts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'changed_at',
        'changed_by_account_id',
        'draft_base_fingerprint',
        'draft_parts',
        'published_base_fingerprint',
        'published_parts',
        'revision',
        'version',
      ],
    },
    'notifications.mail_text_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Buyer assistant settings: insert-only versions, like the support contact.
    'assistant.settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer assistant package 4: conversations are created, counted (turns and last message time
    // only) and purged; messages are written once and go with their conversation (the cascade
    // needs no DELETE on them); spend days are counted up and never deleted.
    'assistant.conversations': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['last_message_at', 'turns'],
    },
    'assistant.messages': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer assistant feedback (B3): written once per message; only the rating, its reason and
    // the time change (the last write wins); it goes with its message by the cascade.
    'assistant.feedback': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['rating', 'reason', 'updated_at'],
    },
    'assistant.spend_days': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    // G7: the daily conversation count that moved out of spend_days; counted up, never deleted.
    'assistant.conversation_days': { table: ['INSERT', 'SELECT', 'UPDATE'], columnUpdate: [] },
    'assistant.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // Seller assistant phase 0: the Market's seller settings are insert-only versions; a seller
    // team's monthly messages and daily spend are counted up and never deleted.
    'assistant.seller_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'assistant.seller_usage_months': { table: ['INSERT', 'SELECT'], columnUpdate: ['messages'] },
    'assistant.seller_spend_days': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['spend_micro_usd'],
    },
    // Seller assistant phase 1 (ChangeSet engine): a set is written once with its rows; the seller
    // discards it, a save uses a row once, and the hourly purge deletes expired sets (rows cascade).
    'assistant.change_sets': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['discarded_at'],
    },
    'assistant.change_set_rows': { table: ['INSERT', 'SELECT'], columnUpdate: ['used_at'] },
    // Notifications (support contact): a change is a new version row; none is updated or deleted.
    'notifications.support_contacts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // In-app notifications package 1: a notice is written once and deleted by retention (90 days,
    // 200 per seller); a read is insert-only and leaves with its notice by the cascade.
    'notifications.in_app_notices': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'notifications.in_app_notice_reads': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing plan PR 5.5: a customer's phone or computer with marketing notifications on; renewed
    // when the site opens on it, deleted when turned off and by retention (90 days).
    'notifications.customer_push_devices': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['device', 'renewed_at', 'session_id', 'subscription_cipher'],
    },
    // Web Push (panel sound phase 2): a member's phone; renewed when the panel opens on it, stamped
    // after a send, deleted at sign-out, on loss of access, when gone and by retention (30 days).
    'notifications.push_devices': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'device',
        'last_event_id',
        'last_sent_at',
        'renewed_at',
        'seller_id',
        'session_id',
        'subscription_cipher',
      ],
    },
    // Phone notification requests by push service and quarter of an hour, deleted after 30 days.
    'notifications.push_delivery_counts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['failed', 'gone', 'refused', 'sent'],
    },
    // One row each time a push service starts to fail; only its end and its notice are set later.
    'notifications.push_delivery_alerts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cleared_at', 'noticed_at'],
    },
    // Offer queue backlog alert: one row per crossing; only cleared_at is set later.
    'notifications.offer_queue_backlog_alerts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cleared_at'],
    },
    // Personalization 1c: a cart reminder is taken once per account, cart change and stage, never
    // updated, and deleted by retention (30 days, the reminder job).
    'notifications.cart_reminders': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Marketing PR 5.3: a customer's last two marketing mails, changed by compare-and-set on the
    // version; deleted when the only one is given back and by retention (30 days).
    'notifications.marketing_mail_slots': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['latest_at', 'previous_at', 'version'],
    },
    // Connections PR 9: an address that bounced or complained, as a one-way mark. Its last event moves
    // on, an admin releases it, and retention deletes it (180 days after the bounce or the release; an open
    // complaint 24 months).
    'notifications.mail_blocks': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['last_event_at', 'released_at', 'released_by_account_id'],
    },
    // Marketing PR 5.4: an automatic email, taken before its send; its state and instant change; it is
    // deleted when it surely did not leave and by retention (30 days). A switch is never deleted.
    'notifications.automatic_mails': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['state', 'taken_at'],
    },
    'notifications.automatic_mail_switches': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['changed_at', 'changed_by_account_id', 'is_on', 'version'],
    },
    // When each automatic email goes out: insert-only versions, like the support contact.
    'notifications.automatic_mail_times': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Reviews v2 phase 5: a review request is inserted once per delivered seller order; only its
    // two taken instants are updated; deleted by retention (30 days after delivery).
    'notifications.review_requests': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['first_taken_at', 'second_taken_at'],
    },
    // Seller sign-up PR 3.4: one row per approved seller; only what was taken is updated; deleted by
    // retention (a year after the approval).
    'notifications.seller_first_days': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['first_live_event_id', 'first_live_taken_at', 'reminder_taken_at'],
    },
    // Marketing PR 6.2: one row per buyer and version of the points program; only the attempts and the
    // sent instant are updated; deleted by retention after 500 days.
    'notifications.points_change_notices': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_try_at', 'sent_at'],
    },
    // Commission settings PR 2 (ADR-0077): one row per seller, change and moment, the same way.
    'notifications.commission_change_notices': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_try_at', 'sent_at'],
    },
    // Who was told about new Terms of use: kept, so no DELETE.
    'notifications.terms_notices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['applies_from', 'attempts', 'next_try_at', 'sent_at'],
    },
    'notifications.points_end_reminders': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_try_at', 'sent_at'],
    },
    // Reviews v2 phase 5b: the count each buyer was last told about their review's helpful votes.
    'notifications.review_helpful_notices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['notified_at', 'notified_count'],
    },
    // Search (Phase 6 package 2): a projection of catalog, upserted by events and the rebuild job
    // and deleted when an Offer is no longer sellable. The vector is set by a trigger, so it is
    // not an updatable column for the application.
    'search.offer_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'category_ids',
        'culture_codes',
        'facet_codes',
        'indexed_at',
        'locale',
        'name',
        'product_id',
        'search_text',
        'seller_id',
        'short_text',
        'text_search_config',
      ],
    },
    // Search attribute filters (A7): the measure values of a document, replaced with it; the
    // reindex progress row of a Market, written by the reindex job and never deleted.
    'search.offer_document_numbers': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Search 1a: the public stores that have indexed Offers, upserted with the Offers' sync.
    'search.store_documents': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['indexed_at', 'name', 'slug', 'text_search_config'],
    },
    'search.offer_variant_documents': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'search.reindex_state': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cursor_offer_id',
        'done_stamp',
        'failure',
        'finished_at',
        'offers_done',
        'started_at',
        'status',
        'target_stamp',
        'updated_at',
      ],
    },
    // Dashboards v2, phase 2: the folded texts of text searches that found nothing, per quarter
    // hour; inserted once, read by reporting's snapshot and purged after 35 days, never updated.
    'search.zero_result_queries': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Search rating boost (buyer reviews and ratings package 5): the star totals of a product,
    // copied from reviews by a job; upserted and deleted when a product has no published review.
    'search.product_ratings': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['bayes_times_1000', 'boost_ppm', 'rating_count', 'rating_sum', 'synced_at'],
    },
    'ordering.order_lines': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Tax step 3: a refund is written once and only settles (state, Stripe refund id, attempts,
    // settled time); its lines and its credit note are insert-only. No row is deleted. Package 6a:
    // once settled it moves only the two ledger bookkeeping columns (marker set once, counter up).
    'ordering.refunds': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'card_settled_at',
        'credit_alerted_at',
        'credit_retry_at',
        'ledger_attempts',
        'ledger_recorded_at',
        'settled_at',
        'state',
        'stripe_refund_id',
      ],
    },
    // Personalization 1d-2: the nightly job deletes a Market's pairs and inserts the new ones.
    'ordering.offer_pairs': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Showcases phase 1: the 15-minute ranking job deletes a Market's ranks and inserts the new ones.
    'ordering.offer_sales_ranks': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Storefront sellers page phase 3: the same job replaces the stores' popularity tiers.
    'ordering.seller_popularity': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Related products phase 1: the nightly job deletes a Market's product pairs and inserts the new ones.
    'ordering.product_pairs': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.refund_lines': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.credit_notes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Tax 3.1: a paid seller order's invoice task (inserted once, then only its state, attempts
    // and the sealed names, which go when it closes),
    // each seller's number series (only its last number grows), and the invoices with their lines,
    // written once and never changed or removed.
    'ordering.invoice_tasks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'facts_sealed', 'next_attempt_at', 'state'],
    },
    'ordering.invoice_sequences': { table: ['INSERT', 'SELECT'], columnUpdate: ['last_number'] },
    'ordering.invoices': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.invoice_lines': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Tax 3.2: a note of a refund is written once; only the state of its task moves.
    'ordering.adjustment_note_tasks': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_attempt_at', 'state'],
    },
    'ordering.adjustment_notes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.adjustment_note_lines': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Order detail decision 3: admin internal notes, sealed under the customer; written once, never
    // changed or removed.
    'ordering.admin_order_notes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Order detail decision 3: a seller's own notes on its seller order, sealed under the customer;
    // written once, never changed or removed.
    'ordering.seller_order_notes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Buyer-first claims (dashboards v2): one row per buyer and per buyer and seller, inserted once
    // by the confirming unit (ON CONFLICT DO NOTHING) and never changed or removed.
    'ordering.buyer_first_orders': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'ordering.buyer_first_seller_orders': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Seller refund caps (owner decision 2026-11-11; ordering.md 3.12c): an admin sets, edits and
    // removes a cap (the id, Market and seller never change); the guard row per seller is
    // inserted once, then moves only its check time and alert bookkeeping. No guard is deleted.
    'ordering.seller_refund_limits': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'currency',
        'max_amount',
        'max_count',
        'updated_at',
        'updated_by_account_id',
        'version',
      ],
    },
    'ordering.seller_refund_guards': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['alerts', 'checked_at', 'last_alerted_at'],
    },
    // The payment time limit of card orders: insert-only versions, the latest in force.
    'ordering.payment_window_versions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Ship-to retention (owner decision 2026-11-15): one row per Market, inserted once and then
    // edited (never its id or Market); never deleted.
    'ordering.ship_to_retention_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['enabled', 'months', 'updated_at', 'updated_by_account_id', 'version'],
    },
    // Payments (Phase 5 package 2): a verified Stripe event is inserted once; the worker counts
    // its attempts and marks it done. No row is deleted.
    // Payments (Phase 5 package 3): one connected account row per seller and Market; the state
    // columns change as Stripe reports, the identity columns never. No row is deleted.
    // Payments (Phase 5 package 3 leftovers): the waiting period, the payout pause and its applied
    // state are columns the application moves; the change history is insert-only.
    // Stripe's own bills (payments.md 4.10): a fact, inserted once; only the place of the reader moves.
    'payments.account_fee_reads': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['read_to', 'updated_at'],
    },
    'payments.account_fees': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // A closed payout account that was replaced (HP-3): a fact, inserted once.
    'payments.closed_connected_accounts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payments.connected_accounts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'account_ref',
        'account_seq',
        'closed_at',
        'cooling_off_until',
        'created_at',
        'details_submitted',
        'external_account_hmac',
        'first_bank_pending',
        'last_change_id',
        'last_read_at',
        'payout_schedule_applied',
        'payout_schedule_revision',
        'payouts_enabled',
        'payouts_paused_until',
        'requirements_due',
        'requirements_past_due',
        'status',
        'transfers_active',
        'updated_at',
      ],
    },
    'payments.disputes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'evidence_due_by',
        'funds_reinstated',
        'funds_reinstated_at',
        'funds_withdrawn',
        'funds_withdrawn_at',
        'last_read_at',
        'outcome',
        'reason',
        'status',
        'updated_at',
        'version',
      ],
    },
    // Net revenue PR 1.3: a fee Stripe took is a fact, inserted once; only the queue and the
    // place of the history pass move.
    'payments.fee_backfill': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'after',
        'finished_at',
        'started_at',
        'updated_at',
        'window_from',
        'window_to',
      ],
    },
    'payments.fee_charges': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payments.fee_reads': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_attempt_at', 'read_at', 'state'],
    },
    'payments.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    // "This wasn't me": a report is inserted once; only its later steps are written (trigger: once each).
    'payments.payout_account_change_reports': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'owner_withdrawn_at',
        'owner_withdrawn_by_account_id',
        'pause_ended_at',
        'pause_ending_noted_at',
        'resolution_code',
        'resolved_at',
        'resolved_by_account_id',
      ],
    },
    'payments.payout_account_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payments.payout_account_reminders': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Package 6c: a transfer is inserted once; only its state, Stripe id, reversed amount, send
    // count, lease and instants move (a trigger keeps the machine); the content never changes.
    'payments.transfer_executions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'abandoned_at',
        'executed_at',
        'failure_code',
        'fence_breached_at',
        'lease_until',
        'provider_transfer_ref',
        'reversed_minor',
        'send_count',
        'state',
        'updated_at',
        'version',
      ],
    },
    // Accounting 0.4: an admin's permit for one transfer above the limit; insert-only (a trigger too).
    'payments.transfer_permits': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'payments.stripe_events': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'attempts_base', 'next_attempt_at', 'outcome', 'processed_at'],
    },
    // Accounting 1.5: who ran a failed event again; insert-only (a trigger too).
    'payments.stripe_event_reruns': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Who looked at a refused card payment, with a note; insert-only (a trigger too).
    'payments.stripe_event_reviews': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md section 7 (slice 1): the outbox is immutable to the application
    // but for the relay's mark; no DELETE on products or variants, ever (Q-K2: a discard is a
    // status and a retired variant). The identity columns of a product and a variant never change;
    // `type_code` and `variant_model` change only together, simple to configurable (Add sizes).
    'catalog.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'catalog.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.products': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'brand_id',
        'brand_text',
        'brand_text_key',
        'discarded_at',
        'family_code',
        'last_changed_at',
        'matched_into_product_id',
        'owner_seller_id',
        'own_brand',
        'paused_at',
        'paused_by_account_id',
        'pending_revision_id',
        'pending_submitted_at',
        'promoted_at',
        'published_revision_id',
        'retired_at',
        'scope',
        'status',
        'type_code',
        'variant_model',
        'version',
        'withdrawn_at',
      ],
    },
    // Catalog brand package: a brand is never deleted (a trigger refuses it); identity, origin and
    // creation columns never change; an alias only moves to another brand (a merge); a queue row
    // only gets its outcome.
    'catalog.brands': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'approved_by',
        'archive_reason',
        'header_focus_x',
        'header_focus_y',
        'header_image_id',
        'logo_alt',
        'logo_image_id',
        'merged_into_id',
        'name',
        'name_key',
        'origin_country',
        'seo_description',
        'seo_noindex',
        'seo_title',
        'slug',
        'status',
        'summary',
        'summary_changed_at',
        'updated_at',
        'version',
      ],
    },
    // Brands upgrade PR 3.1: a translation is written, changed and removed by the page save.
    'catalog.brand_texts': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['source_fingerprint', 'summary', 'updated_at', 'updated_by'],
    },
    // Brands v2 phase 2: an admin may remove an alias (the brand page's alias editor).
    'catalog.brand_aliases': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['brand_id'],
    },
    // Brands upgrade PR 2.3: a spelling set aside is added by an archive and removed by a Restore.
    'catalog.brand_archived_aliases': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Brands v2 phase 2: brand pictures and their renditions are insert-only.
    'catalog.brand_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.brand_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.brand_merge_candidates': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['resolution', 'resolved_at', 'resolved_by', 'status'],
    },
    // Brands upgrade PR 2.1: a merge record only gets its Undo; a Market's run only its notice,
    // counts and Undo; the moved products are written once and purged after 30 days.
    'catalog.brand_merges': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['open_runs', 'undone_at', 'undone_by', 'version'],
    },
    'catalog.brand_merge_runs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'notice_state',
        'products_back',
        'products_kept',
        'products_linked',
        'products_moved',
        'undone_at',
        'undone_by',
        'version',
      ],
    },
    'catalog.brand_merge_moves': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Brands v2 phase 3: an ignored brand name is added or removed, never changed.
    'catalog.ignored_brand_names': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Catalog business-activity package: the code and creator never change; names and category links
    // are replaced as a set, so they may be deleted (as the activity itself, while unused).
    // Business activities v2 phase 5: an edit replaces the review checklist.
    'catalog.business_activities': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['description', 'review_checklist', 'status', 'updated_at', 'version'],
    },
    'catalog.business_activity_names': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['name'],
    },
    // Business activities v2 phase 2: the history of an activity's definition, insert-only.
    'catalog.business_activity_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Business activities v2 phase 4: a per-seller category exception is added or removed, never changed.
    'catalog.category_exceptions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'catalog.category_age_rules': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['minimum_age', 'updated_at', 'updated_by'],
    },
    'catalog.category_allergen_presets': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['mark', 'updated_at', 'updated_by'],
    },
    // Tax section 1.3 (ADR-0073 decision 8): a rule is never deleted, its versions are insert-only
    // and a draft is written once and deleted.
    'catalog.category_tax_rules': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['choice', 'tax_category_code', 'updated_at', 'updated_by', 'version'],
    },
    'catalog.category_tax_rule_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.category_tax_drafts': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Tax section 1.5: an accepted tax difference is written once and ended once, never deleted.
    'catalog.product_tax_acceptances': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['end_kind', 'ended_at', 'ended_by'],
    },
    // Tax section 1.6: what a correction says is written once; only its progress moves.
    // DELETE reaches drafts only: triggers refuse the rest.
    'catalog.product_tax_corrections': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'confirmed_at',
        'finished_at',
        'lease_expires_at',
        'lease_holder',
        'state',
        'version',
      ],
    },
    'catalog.product_tax_correction_items': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'handled_at',
        'notice_attempts',
        'notice_failed_at',
        'notice_next_attempt_at',
        'revision_id',
        'seller_notified_at',
        'skip_code',
        'state',
      ],
    },
    'catalog.product_links': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.business_activity_categories': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    // Multi-culture package 1: a culture's code, creator and creation time never change and it is
    // never deleted (made inactive); names are deleted and re-inserted as a set; a mark row is upserted or deleted.
    'catalog.cultures': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'badge_colour',
        'display_order',
        'is_default',
        'required_certification_type',
        'status',
        'updated_at',
        'version',
      ],
    },
    'catalog.culture_names': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'catalog.culture_categories': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['certification_mark', 'updated_at', 'updated_by', 'visible'],
    },
    // Product tags package T1: a topic's slug and creator never change and a topic is archived,
    // never deleted; its terms are replaced as a set, so they may be deleted, never updated.
    'catalog.topics': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['intro', 'status', 'topic_group', 'updated_at', 'version'],
    },
    'catalog.topic_terms': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_variants': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_at', 'retired_at', 'state'],
    },
    'catalog.product_code_counters': { table: ['INSERT', 'SELECT'], columnUpdate: ['next_value'] },
    // docs/design/data/catalog.md section 7 (slice 2): the tree is never deleted from; a category's
    // creator kind never changes (C3a: the slug may change, its old value goes to the history); revisions and their names are insert-only.
    'catalog.category_trees': { table: ['INSERT', 'SELECT'], columnUpdate: ['version'] },
    'catalog.platform_categories': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'hidden_by_id',
        'image_id',
        'merged_into_id',
        'parent_id',
        'position',
        'published_revision_id',
        'seo_description',
        'seo_noindex',
        'seo_title',
        'show_in_menu',
        'slug',
        'status',
        'version',
      ],
    },
    'catalog.platform_category_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.platform_category_revision_names': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Categories package C2: per-locale content and the slug history are insert-only.
    'catalog.platform_category_revision_texts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.platform_category_slug_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Categories package C3c: one image per category; a replace deletes the old row (its renditions
    // go by cascade) and inserts the new one, so neither table is ever updated.
    'catalog.category_images': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.category_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Categories package C5a (Move products): the job moves through its states by column; its
    // source, target, reason and author are written once. An item is written once and only its
    // outcome and seller-notice tries change. No DELETE: the jobs are the audit trail of a bulk
    // publish.
    'catalog.category_product_move_jobs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'cursor_product_id',
        'failed_count',
        'finished_at',
        'lease_expires_at',
        'lease_holder',
        'moved_count',
        'scan_outcome',
        'skipped_count',
        'started_at',
        'state',
        'total_count',
        'version',
      ],
    },
    'catalog.category_product_move_items': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'notice_attempts',
        'notice_failed_at',
        'notice_next_attempt_at',
        'revision_id',
        'seller_notified_at',
        'state',
      ],
    },
    // docs/design/data/catalog.md section 7 (slice 3): definitions and families are never deleted;
    // code, type and the localizable flag stay on the root, fixed by the column grant; the
    // material and variant-option flags live in insert-only revisions.
    'catalog.attribute_definitions': {
      table: ['INSERT', 'SELECT'],
      // `merged_into_id` is set once, with the archive of a merged attribute (attributes A8);
      // `data_type` moves only on the listed conversions, with a new revision (attributes A8).
      columnUpdate: ['data_type', 'merged_into_id', 'published_revision_id', 'status', 'version'],
    },
    // Attributes A8: where a merged attribute's values go (insert-only).
    'catalog.attribute_merge_options': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.attribute_definition_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Attributes A2: the status moves once, in these columns only (data design 3.21).
    'catalog.attribute_relaxation_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['cancel_reason', 'closed_at', 'confirmed_by_account_id', 'status', 'version'],
    },
    // Product tags T5: same shape as the value suggestions: a decision and a notice move only.
    'catalog.topic_suggestions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'notice_attempts',
        'notice_next_attempt_at',
        'notice_state',
        'reject_reason',
        'status',
        'topic_id',
        'version',
      ],
    },
    // Attributes A5: a decision and a notice move are the only updates, in these columns (data
    // design 3.30); a suggestion is never deleted.
    'catalog.attribute_value_suggestions': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'notice_attempts',
        'notice_next_attempt_at',
        'notice_state',
        'option_code',
        'reject_reason',
        'status',
        'version',
      ],
    },
    'catalog.attribute_definition_revision_options': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'catalog.attribute_families': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_revision_id', 'status', 'version'],
    },
    'catalog.attribute_family_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Attributes A4 (categories C8): a category's links; the pointer and version move, revisions never.
    'catalog.category_attribute_links': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['published_revision_id', 'version'],
    },
    'catalog.category_attribute_link_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Variants V6: the variant type settings root moves its current revision and version; the
    // revisions are insert-only.
    // Variants V7: a decision and a notice move are the only updates, in these columns; a request
    // is never deleted.
    'catalog.variant_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decline_reason',
        'notice_attempts',
        'notice_next_attempt_at',
        'notice_state',
        'resolved_variant_id',
        'status',
        'version',
      ],
    },
    'catalog.variant_type_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['current_revision_id', 'version'],
    },
    'catalog.variant_type_setting_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md section 7 (slice 4): the working copy and the counters are
    // mutable and deleted from; the five revision tables are insert-only (CA3).
    'catalog.product_working_copies': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    'catalog.product_revisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_texts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_categories': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_topics': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_variants': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_decisions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // AI writer provenance (data design 3.25): fingerprints of issued texts, insert-only; the
    // rows go with the product by the cascade.
    'catalog.ai_listing_suggestions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photos (slice 13): a photo is inserted, read and deleted while no revision uses it; its
    // renditions go with it by the cascade; the revision's photo rows are insert-only. A photo's state
    // and its takedown columns are updated (takedown, forward-only by trigger).
    'catalog.product_images': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['state', 'taken_down_at', 'taken_down_by_account_id', 'takedown_reason_code'],
    },
    'catalog.product_image_renditions': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.product_revision_images': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio phase 1a: a master and a settings version are written once; a job is inserted and
    // then moved along by the photo worker (only the columns that move).
    'catalog.product_image_masters': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.photo_studio_settings': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio phase 2c-1: one row per cutout the worker starts (the daily cap's count).
    'catalog.photo_studio_cutout_runs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio phase 2d: one row per seller photo counted against the monthly quota.
    'catalog.photo_studio_seller_cutouts': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio 3g: a photo's invisible mark number, written once.
    'catalog.product_image_marks': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio phase 1c: quality control of a photo, written once with the studio job's result.
    'catalog.product_image_quality': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio 3d-2: an admin's «Looks fine» mark on a photo, inserted or deleted.
    'catalog.product_image_looks_fine': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // Photo studio phase 1d: which version of a photo the shop shows; one row per photo, upserted.
    'catalog.product_image_studio_choices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['choice', 'chosen_at', 'chosen_by_account_id', 'original_forced'],
    },
    // Photo studio phase 1b: the studio version of a photo, inserted once, deleted when superseded.
    'catalog.product_image_studio_renditions': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [],
    },
    'catalog.photo_studio_jobs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'failure_code',
        'finished_at',
        'heartbeat_at',
        'lease_expires_at',
        'locked_by',
        'started_at',
        'status',
        'steps',
      ],
    },
    'catalog.rate_counters': {
      table: ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
      columnUpdate: [],
    },
    // docs/design/data/catalog.md section 7 (slice 7): no DELETE on offers (Q-K2: a discarded
    // draft's Offer becomes `deleted`); the seller, identity and creation columns never change;
    // the Offer history is insert-only (CA3).
    'catalog.offers': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attestation_account_id',
        'attestation_recorded_at',
        'condition_code',
        'deleted_at',
        'description',
        'first_published_at',
        'handling',
        'listed',
        'off_sale_description_claim_text',
        'off_sale_product_not_listed',
        'off_sale_product_paused',
        'off_sale_product_retired',
        'off_sale_tag_suspended',
        'off_sale_type_not_allowed',
        'product_id',
        'seller_sku',
        'shelf_category_id',
        'status',
        'submitted_at',
        'version',
      ],
    },
    // DELETE only for a seller of purged_sellers (trigger; data design 10.1).
    'catalog.offer_history': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.purged_sellers': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.offer_review_checklist_ticks': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.offer_review_referrals': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Slice 2c: a held Offer edit is decided once; only the decision columns move; never deleted.
    'catalog.offer_pending_changes': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_note',
        'status',
        'superseded_cause',
      ],
    },
    // Slice 6: a post-publication review row gains reasons while open and is decided once; its
    // identity never moves; the reasons received are insert-only.
    'catalog.offer_post_reviews': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_reason_code',
        'misconduct',
        'note',
        'reasons',
        'sample_doubled',
        'sample_percent',
        'status',
        'updated_at',
        'version',
      ],
    },
    'catalog.offer_post_review_reasons': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Diet and allergen DA2: a Diet review row gains reasons while open and is decided once; its
    // product, revision and facts fingerprint never move.
    'catalog.product_diet_reviews': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'note',
        'reasons',
        'reject_reason',
        'status',
        'updated_at',
        'version',
      ],
    },
    // Diet and allergen DA2 part 4: a product's "last verified" date moves; its product never.
    'catalog.product_food_verifications': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['account_id', 'facts_hash', 'reminded_at', 'source', 'verified_at', 'version'],
    },
    // Diet and allergen DA2 part 4: a buyer's report of a mistake; account erasure clears its
    // account id and the purge deletes it after two years (the table's guard allows only these).
    'catalog.product_diet_reports': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['account_id'],
    },
    // Slice 4: a standing moves its probation state and version, never its identity; credits and
    // the category flag change log are insert-only; a category's flags move with their at/by.
    'catalog.seller_review_standings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'consecutive_changes_needed',
        'epoch',
        'target_kind',
        'trust_lost_at',
        'trusted_at',
        'updated_at',
        'version',
      ],
    },
    'catalog.seller_review_credits': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'catalog.category_offer_review_flags': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'always_review',
        'always_review_changed_at',
        'always_review_changed_by_account_id',
        'review_stop',
        'review_stop_changed_at',
        'review_stop_changed_by_account_id',
        'version',
      ],
    },
    'catalog.category_offer_review_changes': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Categories C9a (data design 3.22): only the decision moves on a proposal; only the status,
    // the merge target and the version on a shelf; a shelf's names are written once with it.
    'catalog.category_proposals': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'created_seller_category_id',
        'decided_at',
        'decided_by_account_id',
        'reason_code',
        'status',
        'version',
      ],
    },
    'catalog.seller_categories': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['merged_into_id', 'status', 'version'],
    },
    'catalog.seller_category_names': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md 3.15, 3.16 (slice 8): a tag's type, Offer, seller and creation
    // never change; its status, claim copy and removal do. The history is insert-only.
    'catalog.offer_tags': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'badge_data',
        'basis',
        'certificate_id',
        'certificate_kind',
        'certificate_version_id',
        'change_seq',
        'copy_revision_id',
        'copy_revision_published',
        'evaluated_at',
        'inputs_hash',
        'issuer_id',
        'last_change_cause',
        'last_reason_code',
        'policy_revision_id',
        'removed_at',
        'removed_by_account_id',
        'removed_by_kind',
        'status',
        'status_changed_at',
        'type_revision_id',
        'valid_until',
      ],
    },
    'catalog.offer_tag_history': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md 3.18 (slice 11): the fan-out queue moves its state, cursor and
    // counts; what it names never changes. No DELETE until the purge of 10.3. `created_at` since
    // categories C4a: a category change reopens a request with a later one.
    'catalog.tag_reevaluation_requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['counts', 'created_at', 'cursor_offer_id', 'settled_at', 'state'],
    },
    // docs/design/data/catalog.md 3.27 (certification slice 15, request C-6): a warning to an Offer
    // owner moves its state, outcome, attempts and next try; what it names never changes. No
    // DELETE until a purge lands.
    'catalog.offer_owner_notices': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['attempts', 'next_attempt_at', 'outcome', 'settled_at', 'state'],
    },
    // docs/design/data/catalog.md 2.4 (variants V5): the per-sell-unit SKU and selling switch move
    // by column; the owner, Offer and variant never change. No DELETE: a row is never deleted.
    'catalog.offer_sell_units': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['selling', 'updated_at', 'variant_sku', 'version'],
    },
    // Append-only: written by the trigger on offer_sell_units.
    'catalog.offer_sell_unit_switches': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md 3.32: "Email sellers". A pair is claimed again by replacing its
    // content; the keys and the tenant never change, and rows are never deleted.
    'catalog.missing_details_emails': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'attempts',
        'missing_labels',
        'outcome',
        'product_name',
        'requested_at',
        'requested_by',
        'seller_name',
        'settled_at',
        'state',
      ],
    },
    // docs/design/data/catalog.md 3.29: the admin product import. A job moves through its states by
    // column and a row records its result as the run goes; DELETE belongs to the purge (old jobs,
    // and with them their rows).
    'catalog.platform_import_jobs': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'added_rows',
        'failed_rows',
        'file_deleted_at',
        'finished_at',
        'lease_until',
        'not_before',
        'skip_errors',
        'start_as',
        'started_at',
        'state',
        'stop_reason',
        'to_import',
        'version',
      ],
    },
    'catalog.platform_import_rows': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['product_code', 'product_id', 'run_code', 'run_state'],
    },
    // docs/design/data/catalog.md 3.29-2: a picture staged for an admin import (photo step); never updated.
    'catalog.platform_import_photos': { table: ['DELETE', 'INSERT', 'SELECT'], columnUpdate: [] },
    // docs/design/data/catalog.md 3.31: the seller import. Same shape as the admin import's tables;
    // a photo row is reserved, then its image id is set once (DELETE: a failed upload's reservation
    // and the purge, with its job).
    'catalog.seller_import_jobs': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'created_rows',
        'ended_at',
        'failed_rows',
        'file_deleted_at',
        'finished_at',
        'last_turn_at',
        'lease_until',
        'not_before',
        'skip_errors',
        'started_at',
        'state',
        'stop_reason',
        'to_import',
        'unchanged_rows',
        'updated_rows',
        'version',
      ],
    },
    'catalog.seller_import_rows': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['offer_id', 'product_code', 'product_id', 'run_code', 'run_state'],
    },
    'catalog.seller_import_photos': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['image_id'],
    },
    // docs/design/data/pricing.md section 7 (slice 1): the outbox is immutable to the application
    // but for the relay's mark; the inbox gets DELETE with the prune job. A series' Offer, seller
    // and currency never change; a regular record's content never changes (only its status,
    // decision, supersede and period-end columns, once each, under the write-once trigger);
    // tombstones are insert-only; the refusal counters are purged.
    'pricing.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'pricing.inbox': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.purged_sellers': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.price_series': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['retire_cause', 'retired_at', 'version'],
    },
    'pricing.regular_price_records': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_note',
        'decision_reason_code',
        'effective_from',
        'effective_to',
        'status',
        'supersede_cause',
        'superseded_at',
        'superseded_by_record_id',
      ],
    },
    // Special price records (slice 5): content never changes; status, decision, supersede,
    // withdraw and effective-start columns are written once under the write-once trigger.
    'pricing.special_price_records': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'decided_at',
        'decided_by_account_id',
        'decision_note',
        'decision_reason_code',
        'effective_from',
        'status',
        'supersede_cause',
        'superseded_at',
        'superseded_by_record_id',
        'withdraw_cause',
        'withdrawn_at',
      ],
    },
    // Boundary markers (D 11): insert-only. Write counters: count and window, purged.
    'pricing.special_price_boundaries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.write_rate_counters': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['count', 'window_started_at'],
    },
    // Cost (slice 3; data design 3.7, 7): a series' Offer, seller and currency never change;
    // records are insert-only (append-only triggers refuse UPDATE, DELETE and TRUNCATE too).
    'pricing.cost_series': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['retire_cause', 'retired_at', 'version'],
    },
    'pricing.cost_records': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.retired_offers': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.retired_variants': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'pricing.write_refusal_throttles': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['window_started_at'],
    },
    // R4 first-price checks (offer approval slice 3): insert-only, except the one re-check and
    // the review reason it may change. No DELETE (triggers refuse it too).
    'pricing.first_price_checks': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: [
        'post_review_reason',
        'recheck_amount_minor',
        'recheck_outcome',
        'recheck_reference_amount_minor',
        'rechecked_at',
      ],
    },
    // The per-actor counter of M7 (pricing-data 12.1: a proposed shape, pending sign-off).
    'pricing.write_refusal_actor_throttles': {
      table: ['DELETE', 'INSERT', 'SELECT'],
      columnUpdate: ['recorded_count', 'suppressed_count', 'window_started_at'],
    },
    // SOC package 2 (docs/design/data/security.md 2): an alert changes only its state columns
    // and never after it is resolved; deliveries and digest runs are insert-only; the evaluator
    // run of a Market records its finish. No DELETE anywhere (triggers refuse it too).
    'security.alerts': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'acknowledged_at',
        'acknowledged_by',
        'event_count',
        'last_event_at',
        'next_notify_at',
        'notify_step',
        'resolution',
        'resolution_note',
        'resolved_at',
        'resolved_by',
        'state',
        'version',
      ],
    },
    'security.alert_deliveries': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    // Written by the backup container as the superuser (ADR-0087); the platform only marks a run as audited.
    'security.backup_runs': { table: ['SELECT'], columnUpdate: ['audited_in'] },
    'security.backup_status': { table: ['SELECT'], columnUpdate: [] },
    'security.digest_runs': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'security.evaluator_runs': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['finished_at', 'opened'],
    },
    // System requests (Admin Inbox): a request changes only its decision, supersession and comment
    // count (triggers keep a decision and a supersession final); activity is append-only; no
    // DELETE anywhere (triggers refuse it too).
    'system_requests.requests': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: [
        'comment_count',
        'decided_at',
        'decided_by_account_id',
        'decision',
        'decision_reason',
        'last_reminded_at',
        'status',
        'superseded_by_request_id',
      ],
    },
    // The reminder event the in-app notice follows (as every module's outbox).
    'system_requests.outbox': { table: ['INSERT', 'SELECT'], columnUpdate: ['published_at'] },
    'system_requests.request_activity': { table: ['INSERT', 'SELECT'], columnUpdate: [] },
    'system_requests.request_counters': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['last_number'],
    },
    'system_requests.policy_areas': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['default_risk', 'enabled', 'updated_at', 'updated_by_account_id', 'version'],
    },
    'system_requests.policy_settings': {
      table: ['INSERT', 'SELECT'],
      columnUpdate: ['review_due_days', 'updated_at', 'updated_by_account_id', 'version'],
    },
    'public._prisma_migrations': { table: [], columnUpdate: [] },
  },
  extensions: {
    // Exclusion constraints on `=` of ids (sellers tax registration periods; V2 records later).
    btree_gist: 'extensions',
  },
  securityDefinerFunctions: {
    'commission_payouts.payouts_write_history()':
      'A trigger that records what a payout went through; the application must not be able to write it. ' +
      'Decision: Ali (CTO) and Hassan (security), 2026-12-27, docs/design/data/commission-payouts.md 3.7.',
  },
};
