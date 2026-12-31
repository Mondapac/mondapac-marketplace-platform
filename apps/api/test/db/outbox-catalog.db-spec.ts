import { Client } from 'pg';
import { modelMap } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// Catalog checks of the migrated database (platform persistence design 13, row "Catalog";
// docs/design/data/identity.md 8.4, option A5). Every `outbox` table has the same columns, in
// the same order, with the same types and nullability (PM1); every module outbox of the model
// map exists. The partial indexes, invisible to Prisma's drift check, are exactly the
// checked-in list below. `pg_catalog`, not `information_schema`, so the role does not matter.

/**
 * Every partial index the migrations create, by `schema.index`, with its definition as
 * PostgreSQL prints it. A migration that adds, drops or changes one changes this list.
 */
const PARTIAL_INDEXES: Readonly<Record<string, string>> = {
  // Agents B1 part 3b: duplicate business identifiers are found by their HMAC (none once erased),
  // and the relay's claim index of agents.outbox.
  'agents.agents_market_id_identifier_hmac_idx':
    'CREATE INDEX agents_market_id_identifier_hmac_idx ON agents.agents USING btree (market_id, identifier_hmac) WHERE (identifier_hmac IS NOT NULL)',
  // The redeem finds the open code reserved for the signed-in agent's account.
  'agents.join_codes_market_id_reserved_account_id_open_key':
    'CREATE UNIQUE INDEX join_codes_market_id_reserved_account_id_open_key ON agents.join_codes USING btree (market_id, reserved_account_id) WHERE ((reserved_account_id IS NOT NULL) AND (closed_at IS NULL))',
  'agents.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON agents.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Agents B1 part 3a: one open join code per email in the Market.
  'agents.join_codes_market_id_email_hmac_open_key':
    'CREATE UNIQUE INDEX join_codes_market_id_email_hmac_open_key ON agents.join_codes USING btree (market_id, email_hmac) WHERE (closed_at IS NULL)',
  // Buyer assistant insights (B3): the admin reads assistant replies by Market and time, and the
  // flagged ones (unavailable, tool-failed, empty search) through their own small index.
  'assistant.messages_market_id_created_at_idx':
    "CREATE INDEX messages_market_id_created_at_idx ON assistant.messages USING btree (market_id, created_at) WHERE ((role)::text = 'assistant'::text)",
  'assistant.messages_market_id_created_at_unanswered_idx':
    "CREATE INDEX messages_market_id_created_at_unanswered_idx ON assistant.messages USING btree (market_id, created_at) WHERE (((role)::text = 'assistant'::text) AND (empty_search OR (notices && ARRAY['unavailable'::character varying(32), 'tool-failed'::character varying(32)])))",
  // Lists (B0-2): one column choice per account and list, in an admin and a store form.
  'lists.column_preferences_owner_list_key':
    'CREATE UNIQUE INDEX column_preferences_owner_list_key ON lists.column_preferences USING btree (market_id, owner_account_id, list_key) WHERE (seller_id IS NULL)',
  'lists.column_preferences_seller_owner_list_key':
    'CREATE UNIQUE INDEX column_preferences_seller_owner_list_key ON lists.column_preferences USING btree (market_id, seller_id, owner_account_id, list_key) WHERE (seller_id IS NOT NULL)',
  // Lists (ADR-0049): one saved-filter name per owner and list, and one shared name per list.
  'lists.saved_filters_owner_name_key':
    'CREATE UNIQUE INDEX saved_filters_owner_name_key ON lists.saved_filters USING btree (market_id, list_key, owner_account_id, lower(name)) WHERE (seller_id IS NULL)',
  'lists.saved_filters_seller_owner_name_key':
    'CREATE UNIQUE INDEX saved_filters_seller_owner_name_key ON lists.saved_filters USING btree (market_id, seller_id, list_key, owner_account_id, lower(name)) WHERE (seller_id IS NOT NULL)',
  'lists.saved_filters_seller_shared_name_key':
    "CREATE UNIQUE INDEX saved_filters_seller_shared_name_key ON lists.saved_filters USING btree (market_id, seller_id, list_key, lower(name)) WHERE ((visibility = 'everyone'::text) AND (seller_id IS NOT NULL))",
  'lists.saved_filters_shared_name_key':
    "CREATE UNIQUE INDEX saved_filters_shared_name_key ON lists.saved_filters USING btree (market_id, list_key, lower(name)) WHERE ((visibility = 'everyone'::text) AND (seller_id IS NULL))",
  // Assistant (stage 0, B2): a signed-in buyer's own conversations; guest rows stay out.
  'assistant.conversations_market_id_account_id_last_message_at_id_idx':
    'CREATE INDEX conversations_market_id_account_id_last_message_at_id_idx ON assistant.conversations USING btree (market_id, account_id, last_message_at DESC, id DESC) WHERE (account_id IS NOT NULL)',
  // Blog (blog package 1): one open and one live version per post, one featured post per Market,
  // the public list and the worker's due-posts index, and the outbox's unpublished index.
  'assistant.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON assistant.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Customers phase 2b, part 4: legal's outbox (consent changed).
  'languages.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON languages.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Languages: the list and the counts of the texts that need a human review.
  'languages.translations_needs_human_review_idx':
    'CREATE INDEX translations_needs_human_review_idx ON languages.translations USING btree (market_id, language, key) WHERE needs_human_review',
  // Legal: who agreed to marketing in a time (the welcome email).
  'legal.marketing_consents_granted_changed_at_idx':
    'CREATE INDEX marketing_consents_granted_changed_at_idx ON legal.marketing_consents USING btree (market_id, channel, changed_at) WHERE granted',
  'legal.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON legal.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'reviews.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON reviews.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'system_requests.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON system_requests.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'system_requests.requests_one_open_proposal_key':
    "CREATE UNIQUE INDEX requests_one_open_proposal_key ON system_requests.requests USING btree (market_id, subject_kind, subject_ref) WHERE ((mode = 'approval'::text) AND (status = 'open'::text))",
  'blog.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON blog.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'blog.post_versions_market_id_category_id_idx':
    'CREATE INDEX post_versions_market_id_category_id_idx ON blog.post_versions USING btree (market_id, category_id) WHERE (category_id IS NOT NULL)',
  'blog.post_versions_one_live_key':
    "CREATE UNIQUE INDEX post_versions_one_live_key ON blog.post_versions USING btree (market_id, post_id) WHERE (state = 'live'::text)",
  'blog.post_versions_one_open_key':
    "CREATE UNIQUE INDEX post_versions_one_open_key ON blog.post_versions USING btree (market_id, post_id) WHERE (state = ANY (ARRAY['draft'::text, 'in_review'::text, 'returned'::text, 'approved'::text]))",
  'blog.posts_market_id_published_at_published_idx':
    "CREATE INDEX posts_market_id_published_at_published_idx ON blog.posts USING btree (market_id, published_at DESC, id DESC) WHERE (status = 'published'::text)",
  'blog.posts_market_id_scheduled_at_idx':
    'CREATE INDEX posts_market_id_scheduled_at_idx ON blog.posts USING btree (market_id, scheduled_at, id) WHERE (scheduled_at IS NOT NULL)',
  'blog.posts_one_featured_key':
    'CREATE UNIQUE INDEX posts_one_featured_key ON blog.posts USING btree (market_id) WHERE featured',
  // Cart (speed mode): one active cart per account, one cart per guest token hash.
  'cart.carts_market_id_account_id_active_key':
    "CREATE UNIQUE INDEX carts_market_id_account_id_active_key ON cart.carts USING btree (market_id, account_id) WHERE ((account_id IS NOT NULL) AND (status = 'active'::text))",
  'cart.carts_market_id_guest_token_hash_key':
    'CREATE UNIQUE INDEX carts_market_id_guest_token_hash_key ON cart.carts USING btree (market_id, guest_token_hash) WHERE (guest_token_hash IS NOT NULL)',
  // Attributes A8: the merge pointer is looked up by target (the impact of a merge).
  'catalog.attribute_definitions_market_id_merged_into_id_idx':
    'CREATE INDEX attribute_definitions_market_id_merged_into_id_idx ON catalog.attribute_definitions USING btree (market_id, merged_into_id) WHERE (merged_into_id IS NOT NULL)',
  // Brands upgrade PR 2.1: one open merge per source brand; the held seller notices due.
  'catalog.brand_merges_open_source_key':
    'CREATE UNIQUE INDEX brand_merges_open_source_key ON catalog.brand_merges USING btree (source_brand_id) WHERE (undone_at IS NULL)',
  'catalog.brand_merge_runs_pending_notice_idx':
    "CREATE INDEX brand_merge_runs_pending_notice_idx ON catalog.brand_merge_runs USING btree (market_id, notice_due_at) WHERE (notice_state = 'pending'::text)",
  // Photo studio phase 1a: the worker's queue scan reads only queued jobs and running leases.
  'catalog.photo_studio_jobs_queued_idx':
    "CREATE INDEX photo_studio_jobs_queued_idx ON catalog.photo_studio_jobs USING btree (market_id, priority, created_at, id) WHERE (status = 'queued'::text)",
  'catalog.photo_studio_jobs_running_idx':
    "CREATE INDEX photo_studio_jobs_running_idx ON catalog.photo_studio_jobs USING btree (market_id, lease_expires_at) WHERE (status = 'running'::text)",
  // Photo studio phase 2d: the upload's jobs stay idempotent; a seller's Remove background is a job
  // of its own, at most one open per photo.
  'catalog.photo_studio_jobs_work_key':
    'CREATE UNIQUE INDEX photo_studio_jobs_work_key ON catalog.photo_studio_jobs USING btree (market_id, image_id, settings_version, engine_version) WHERE ((cutout_requested_by IS NULL) AND (reprocess_requested_by IS NULL))',
  'catalog.photo_studio_jobs_requests_idx':
    'CREATE INDEX photo_studio_jobs_requests_idx ON catalog.photo_studio_jobs USING btree (market_id, created_at) WHERE (cutout_requested_by IS NOT NULL)',
  'catalog.photo_studio_jobs_open_request_key':
    "CREATE UNIQUE INDEX photo_studio_jobs_open_request_key ON catalog.photo_studio_jobs USING btree (market_id, image_id) WHERE ((cutout_requested_by IS NOT NULL) AND (status = ANY (ARRAY['queued'::text, 'running'::text])))",
  // Photo studio phase 3c: an admin's re-process of one photo, at most one open per photo.
  'catalog.photo_studio_jobs_open_reprocess_key':
    "CREATE UNIQUE INDEX photo_studio_jobs_open_reprocess_key ON catalog.photo_studio_jobs USING btree (market_id, image_id) WHERE ((reprocess_requested_by IS NOT NULL) AND (status = ANY (ARRAY['queued'::text, 'running'::text])))",
  // Attributes A2: one open relaxation request per attribute definition (data design 3.21).
  'catalog.attribute_relaxation_requests_open_definition_key':
    "CREATE UNIQUE INDEX attribute_relaxation_requests_open_definition_key ON catalog.attribute_relaxation_requests USING btree (market_id, definition_id) WHERE (status = 'open'::text)",
  // Attributes A5: one open suggestion per product and attribute; the due-notice scan (data
  // design 3.30).
  'catalog.attribute_value_suggestions_open_product_definition_key':
    "CREATE UNIQUE INDEX attribute_value_suggestions_open_product_definition_key ON catalog.attribute_value_suggestions USING btree (market_id, product_id, definition_id) WHERE (status = 'open'::text)",
  'catalog.attribute_value_suggestions_notice_due_idx':
    "CREATE INDEX attribute_value_suggestions_notice_due_idx ON catalog.attribute_value_suggestions USING btree (market_id, notice_next_attempt_at, id) WHERE (notice_state = 'pending'::text)",
  // Variants V7: one open request per offer and combination; the due-notice scan.
  'catalog.variant_requests_open_offer_option_key':
    "CREATE UNIQUE INDEX variant_requests_open_offer_option_key ON catalog.variant_requests USING btree (market_id, offer_id, option_key) WHERE (status = 'open'::text)",
  'catalog.variant_requests_open_queue_idx':
    "CREATE INDEX variant_requests_open_queue_idx ON catalog.variant_requests USING btree (market_id, created_at, id) WHERE (status = 'open'::text)",
  'catalog.variant_requests_notice_due_idx':
    "CREATE INDEX variant_requests_notice_due_idx ON catalog.variant_requests USING btree (market_id, notice_next_attempt_at, id) WHERE (notice_state = 'pending'::text)",
  'catalog.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON catalog.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // docs/design/data/catalog.md 3.15 (slice 12): the selection indexes of the certification-event
  // handlers (published copies only, D 5.1a point 5) and the reconciliation order.
  'catalog.offer_tags_market_id_certificate_id_idx':
    "CREATE INDEX offer_tags_market_id_certificate_id_idx ON catalog.offer_tags USING btree (market_id, certificate_id, offer_id) WHERE ((status <> 'removed'::text) AND copy_revision_published)",
  'catalog.offer_tags_market_id_certificate_version_id_idx':
    "CREATE INDEX offer_tags_market_id_certificate_version_id_idx ON catalog.offer_tags USING btree (market_id, certificate_version_id, offer_id) WHERE ((status <> 'removed'::text) AND copy_revision_published)",
  'catalog.offer_tags_market_id_evaluated_at_idx':
    "CREATE INDEX offer_tags_market_id_evaluated_at_idx ON catalog.offer_tags USING btree (market_id, evaluated_at, id) WHERE (status <> ALL (ARRAY['removed'::text, 'pending-publish'::text]))",
  'catalog.offer_tags_market_id_seller_id_offer_id_idx':
    "CREATE INDEX offer_tags_market_id_seller_id_offer_id_idx ON catalog.offer_tags USING btree (market_id, seller_id, offer_id) WHERE ((status <> 'removed'::text) AND copy_revision_published)",
  // Slice 14 (certification): the tags of one type (claim policy, manufacturer certificate).
  // The dashboard's incident count: active tags on their validity end.
  'catalog.offer_tags_market_id_valid_until_active_idx':
    "CREATE INDEX offer_tags_market_id_valid_until_active_idx ON catalog.offer_tags USING btree (market_id, valid_until) WHERE (status = 'active'::text)",
  'catalog.offer_tags_market_id_type_code_offer_id_idx':
    "CREATE INDEX offer_tags_market_id_type_code_offer_id_idx ON catalog.offer_tags USING btree (market_id, type_code, offer_id) WHERE ((status <> 'removed'::text) AND copy_revision_published)",
  // docs/design/data/catalog.md 3.15 (slice 8): one tag that is not removed per Offer and type.
  'catalog.offer_tags_market_id_offer_id_type_code_open_key':
    "CREATE UNIQUE INDEX offer_tags_market_id_offer_id_type_code_open_key ON catalog.offer_tags USING btree (market_id, offer_id, type_code) WHERE (status <> 'removed'::text)",
  // docs/design/data/catalog.md 3.13 (slice 7): one open Offer per seller and product, one open
  // Offer per seller and SKU, the fan-out keyset and the Offer half of the review queue.
  'catalog.offers_market_id_product_id_open_idx':
    "CREATE INDEX offers_market_id_product_id_open_idx ON catalog.offers USING btree (market_id, product_id, id) WHERE (status <> 'deleted'::text)",
  'catalog.offers_market_id_seller_id_product_id_open_key':
    "CREATE UNIQUE INDEX offers_market_id_seller_id_product_id_open_key ON catalog.offers USING btree (market_id, seller_id, product_id) WHERE (status <> 'deleted'::text)",
  'catalog.offers_market_id_seller_id_seller_sku_open_key':
    "CREATE UNIQUE INDEX offers_market_id_seller_id_seller_sku_open_key ON catalog.offers USING btree (market_id, seller_id, seller_sku) WHERE (status <> 'deleted'::text)",
  'catalog.offers_market_id_submitted_at_pending_idx':
    "CREATE INDEX offers_market_id_submitted_at_pending_idx ON catalog.offers USING btree (market_id, submitted_at, id) WHERE (status = 'pending-first-publish'::text)",
  // ADR-0051 slice 2c: one open pending change per Offer; one referral per pending change.
  'catalog.offer_pending_changes_open_offer_key':
    "CREATE UNIQUE INDEX offer_pending_changes_open_offer_key ON catalog.offer_pending_changes USING btree (market_id, offer_id) WHERE (status = 'pending'::text)",
  // Slice 6: one open post-publication review row per Offer.
  'catalog.offer_post_reviews_decided_idx':
    "CREATE INDEX offer_post_reviews_decided_idx ON catalog.offer_post_reviews USING btree (market_id, status, decided_at, opened_at, id) WHERE (status <> 'open'::text)",
  'catalog.offer_post_reviews_open_offer_key':
    "CREATE UNIQUE INDEX offer_post_reviews_open_offer_key ON catalog.offer_post_reviews USING btree (market_id, offer_id) WHERE (status = 'open'::text)",
  'catalog.offer_review_referrals_pending_change_id_key':
    'CREATE UNIQUE INDEX offer_review_referrals_pending_change_id_key ON catalog.offer_review_referrals USING btree (market_id, pending_change_id) WHERE (pending_change_id IS NOT NULL)',
  // Categories C9a (data design 3.22): the Offers on a shelf (cleared when it closes), the admin
  // queue of pending proposals, and one pending proposal per seller, parent and name.
  'catalog.offers_market_id_shelf_category_id_idx':
    'CREATE INDEX offers_market_id_shelf_category_id_idx ON catalog.offers USING btree (market_id, shelf_category_id) WHERE (shelf_category_id IS NOT NULL)',
  'catalog.category_proposals_market_id_created_at_pending_idx':
    "CREATE INDEX category_proposals_market_id_created_at_pending_idx ON catalog.category_proposals USING btree (market_id, created_at, id) WHERE (status = 'pending'::text)",
  'catalog.category_proposals_pending_name_key':
    "CREATE UNIQUE INDEX category_proposals_pending_name_key ON catalog.category_proposals USING btree (market_id, seller_id, platform_parent_id, normalised_name) WHERE (status = 'pending'::text)",
  // docs/design/data/catalog.md 3.27 (certification slice 15): the sender job's claim order.
  'catalog.offer_owner_notices_market_id_next_attempt_at_pending_idx':
    "CREATE INDEX offer_owner_notices_market_id_next_attempt_at_pending_idx ON catalog.offer_owner_notices USING btree (market_id, next_attempt_at, id) WHERE (state = 'pending'::text)",
  // docs/design/data/catalog.md 2.4 (variants V5): a variant SKU is unique per seller.
  'catalog.offer_sell_units_market_id_seller_id_variant_sku_key':
    'CREATE UNIQUE INDEX offer_sell_units_market_id_seller_id_variant_sku_key ON catalog.offer_sell_units USING btree (market_id, seller_id, variant_sku) WHERE (variant_sku IS NOT NULL)',
  // Categories package C5a (Move products): one queued or running move per source category, the
  // runner's claim order, and the moved items whose seller notice is still open.
  'catalog.category_product_move_jobs_market_id_source_open_key':
    "CREATE UNIQUE INDEX category_product_move_jobs_market_id_source_open_key ON catalog.category_product_move_jobs USING btree (market_id, source_category_id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.category_product_move_jobs_market_id_queue_idx':
    "CREATE INDEX category_product_move_jobs_market_id_queue_idx ON catalog.category_product_move_jobs USING btree (market_id, created_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.category_product_move_items_market_id_job_id_unnotified_idx':
    "CREATE INDEX category_product_move_items_market_id_job_id_unnotified_idx ON catalog.category_product_move_items USING btree (market_id, job_id, product_id) WHERE ((state = 'moved'::text) AND (seller_notified_at IS NULL) AND (notice_failed_at IS NULL))",
  // docs/design/data/catalog.md 3.29: the admin product import. One queued or running import per
  // admin, the worker's claim order, and the purge's reach for files still stored.
  'catalog.platform_import_jobs_market_id_file_purge_idx':
    'CREATE INDEX platform_import_jobs_market_id_file_purge_idx ON catalog.platform_import_jobs USING btree (market_id, checked_at, id) WHERE (file_deleted_at IS NULL)',
  'catalog.platform_import_jobs_market_id_queue_idx':
    "CREATE INDEX platform_import_jobs_market_id_queue_idx ON catalog.platform_import_jobs USING btree (market_id, created_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.product_diet_reviews_decided_idx':
    "CREATE INDEX product_diet_reviews_decided_idx ON catalog.product_diet_reviews USING btree (market_id, status, decided_at, opened_at, id) WHERE (status <> 'open'::text)",
  'catalog.product_diet_reviews_open_product_key':
    "CREATE UNIQUE INDEX product_diet_reviews_open_product_key ON catalog.product_diet_reviews USING btree (market_id, product_id) WHERE (status = 'open'::text)",
  'catalog.platform_import_jobs_market_id_account_running_key':
    "CREATE UNIQUE INDEX platform_import_jobs_market_id_account_running_key ON catalog.platform_import_jobs USING btree (market_id, started_by_account_id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  // docs/design/data/catalog.md 3.31: the seller import. One queued or running import per seller,
  // one unconfirmed check per account, the daily row sum, the claim order and the file purge.
  'catalog.seller_import_jobs_market_id_seller_running_key':
    "CREATE UNIQUE INDEX seller_import_jobs_market_id_seller_running_key ON catalog.seller_import_jobs USING btree (market_id, seller_id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.seller_import_jobs_market_id_account_checked_key':
    "CREATE UNIQUE INDEX seller_import_jobs_market_id_account_checked_key ON catalog.seller_import_jobs USING btree (market_id, started_by_account_id) WHERE (state = 'checked'::text)",
  'catalog.seller_import_jobs_market_id_seller_started_at_idx':
    'CREATE INDEX seller_import_jobs_market_id_seller_started_at_idx ON catalog.seller_import_jobs USING btree (market_id, seller_id, started_at) WHERE (started_at IS NOT NULL)',
  'catalog.seller_import_jobs_market_id_queue_idx':
    "CREATE INDEX seller_import_jobs_market_id_queue_idx ON catalog.seller_import_jobs USING btree (market_id, last_turn_at NULLS FIRST, created_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.seller_import_jobs_market_id_file_purge_idx':
    'CREATE INDEX seller_import_jobs_market_id_file_purge_idx ON catalog.seller_import_jobs USING btree (market_id, checked_at, id) WHERE (file_deleted_at IS NULL)',
  // docs/design/data/catalog.md 3.18 (slice 11): one pending fan-out request per product, one
  // request per published revision, one per consumed event, and the job's claim order.
  'catalog.tag_reevaluation_requests_market_id_created_at_pending_idx':
    "CREATE INDEX tag_reevaluation_requests_market_id_created_at_pending_idx ON catalog.tag_reevaluation_requests USING btree (market_id, created_at, id) WHERE (state = 'pending'::text)",
  'catalog.tag_reevaluation_requests_market_id_product_id_pending_key':
    "CREATE UNIQUE INDEX tag_reevaluation_requests_market_id_product_id_pending_key ON catalog.tag_reevaluation_requests USING btree (market_id, product_id) WHERE ((state = 'pending'::text) AND (kind = 'revision-published'::text))",
  'catalog.tag_reevaluation_requests_market_id_product_revision_id_key':
    "CREATE UNIQUE INDEX tag_reevaluation_requests_market_id_product_revision_id_key ON catalog.tag_reevaluation_requests USING btree (market_id, product_revision_id) WHERE (kind = 'revision-published'::text)",
  'catalog.tag_reevaluation_requests_market_id_source_event_id_key':
    'CREATE UNIQUE INDEX tag_reevaluation_requests_market_id_source_event_id_key ON catalog.tag_reevaluation_requests USING btree (market_id, source_event_id, cause) NULLS NOT DISTINCT WHERE (source_event_id IS NOT NULL)',
  'catalog.topic_suggestions_notice_due_idx':
    "CREATE INDEX topic_suggestions_notice_due_idx ON catalog.topic_suggestions USING btree (market_id, notice_next_attempt_at, id) WHERE (notice_state = 'pending'::text)",
  'catalog.topic_suggestions_open_seller_label_key':
    "CREATE UNIQUE INDEX topic_suggestions_open_seller_label_key ON catalog.topic_suggestions USING btree (market_id, seller_id, label_key) WHERE (status = 'open'::text)",
  'catalog.product_revision_categories_market_id_revision_id_primary_key':
    'CREATE UNIQUE INDEX product_revision_categories_market_id_revision_id_primary_key ON catalog.product_revision_categories USING btree (market_id, revision_id) WHERE is_primary',
  'catalog.product_revision_variants_market_id_gtin_idx':
    'CREATE INDEX product_revision_variants_market_id_gtin_idx ON catalog.product_revision_variants USING btree (market_id, gtin) WHERE (gtin IS NOT NULL)',
  'catalog.missing_details_emails_pending_idx':
    "CREATE INDEX missing_details_emails_pending_idx ON catalog.missing_details_emails USING btree (market_id, requested_at, seller_id, product_id) WHERE (state = 'pending'::text)",
  'catalog.product_variants_market_id_product_id_single_key':
    "CREATE UNIQUE INDEX product_variants_market_id_product_id_single_key ON catalog.product_variants USING btree (market_id, product_id) WHERE (variant_model = 'single'::text)",
  'catalog.product_tax_acceptances_market_id_product_id_open_key':
    'CREATE UNIQUE INDEX product_tax_acceptances_market_id_product_id_open_key ON catalog.product_tax_acceptances USING btree (market_id, product_id) WHERE (ended_at IS NULL)',
  'catalog.product_tax_corrections_market_id_draft_idx':
    "CREATE INDEX product_tax_corrections_market_id_draft_idx ON catalog.product_tax_corrections USING btree (market_id, created_at) WHERE (state = 'draft'::text)",
  'catalog.product_tax_corrections_market_id_queue_idx':
    "CREATE INDEX product_tax_corrections_market_id_queue_idx ON catalog.product_tax_corrections USING btree (market_id, confirmed_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'running'::text]))",
  'catalog.products_market_id_owner_seller_id_created_at_idx':
    'CREATE INDEX products_market_id_owner_seller_id_created_at_idx ON catalog.products USING btree (market_id, owner_seller_id, created_at, id) WHERE (owner_seller_id IS NOT NULL)',
  'catalog.products_market_id_pending_submitted_at_idx':
    'CREATE INDEX products_market_id_pending_submitted_at_idx ON catalog.products USING btree (market_id, pending_submitted_at, id) WHERE (pending_revision_id IS NOT NULL)',
  'catalog.products_market_id_published_revision_id_key':
    'CREATE UNIQUE INDEX products_market_id_published_revision_id_key ON catalog.products USING btree (market_id, published_revision_id) WHERE (published_revision_id IS NOT NULL)',
  'certification.issuers_market_id_type_id_accreditation_number_key':
    'CREATE UNIQUE INDEX issuers_market_id_type_id_accreditation_number_key ON certification.issuers USING btree (market_id, type_id, accreditation_number) WHERE (accreditation_number IS NOT NULL)',
  // docs/design/data/certification.md 3.8 (slice 6): the admin queue of open issuer requests, and
  // one open request per seller and type (also the seller's draft-issuer-not-listed code).
  'certification.issuer_requests_market_id_created_at_open_idx':
    "CREATE INDEX issuer_requests_market_id_created_at_open_idx ON certification.issuer_requests USING btree (market_id, created_at, id) WHERE (state = 'open'::text)",
  'certification.issuer_requests_market_id_seller_id_type_id_open_key':
    "CREATE UNIQUE INDEX issuer_requests_market_id_seller_id_type_id_open_key ON certification.issuer_requests USING btree (market_id, seller_id, type_id) WHERE (state = 'open'::text)",
  'certification.relaxation_proposals_market_id_subject_pending_key':
    "CREATE UNIQUE INDEX relaxation_proposals_market_id_subject_pending_key ON certification.relaxation_proposals USING btree (market_id, subject_kind, subject_id) WHERE (state = 'pending'::text)",
  // docs/design/data/certification.md 9.4 (slice 13): the policy rows that name a category (A12).
  'certification.claim_policy_rows_market_id_category_id_idx':
    'CREATE INDEX claim_policy_rows_market_id_category_id_idx ON certification.claim_policy_rows USING btree (market_id, category_id) WHERE (category_id IS NOT NULL)',
  'certification.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON certification.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // docs/design/data/certification.md 3.15, 3.16 (slice 14): the manufacturer certificate's live
  // approvals for the expiry job, one approved pointer per revision, and coverage whole or by
  // variant (ruling L1), on the draft and on each revision.
  'certification.product_certification_draft_coverage_variant_key':
    'CREATE UNIQUE INDEX product_certification_draft_coverage_variant_key ON certification.product_certification_draft_coverage USING btree (market_id, product_certification_id, product_id, variant_id) WHERE (variant_id IS NOT NULL)',
  'certification.product_certification_draft_coverage_whole_key':
    'CREATE UNIQUE INDEX product_certification_draft_coverage_whole_key ON certification.product_certification_draft_coverage USING btree (market_id, product_certification_id, product_id) WHERE (variant_id IS NULL)',
  'certification.product_certifications_market_id_approved_boundary_at_idx':
    "CREATE INDEX product_certifications_market_id_approved_boundary_at_idx ON certification.product_certifications USING btree (market_id, approved_boundary_at) WHERE (status = 'approved'::text)",
  // The dashboard's count of manufacturer certificates waiting for review (dashboards upgrade,
  // phase 1): the certificates that name a pending revision.
  'certification.product_certifications_market_id_pending_idx':
    'CREATE INDEX product_certifications_market_id_pending_idx ON certification.product_certifications USING btree (market_id) INCLUDE (pending_revision_id) WHERE (pending_revision_id IS NOT NULL)',
  'certification.product_certifications_market_id_approved_revision_id_key':
    'CREATE UNIQUE INDEX product_certifications_market_id_approved_revision_id_key ON certification.product_certifications USING btree (market_id, approved_revision_id) WHERE (approved_revision_id IS NOT NULL)',
  'certification.product_revision_coverage_variant_key':
    'CREATE UNIQUE INDEX product_revision_coverage_variant_key ON certification.product_revision_coverage USING btree (market_id, revision_id, product_id, variant_id) WHERE (variant_id IS NOT NULL)',
  'certification.product_revision_coverage_whole_key':
    'CREATE UNIQUE INDEX product_revision_coverage_whole_key ON certification.product_revision_coverage USING btree (market_id, revision_id, product_id) WHERE (variant_id IS NULL)',
  'certification.seller_certifications_market_id_approved_boundary_at_idx':
    "CREATE INDEX seller_certifications_market_id_approved_boundary_at_idx ON certification.seller_certifications USING btree (market_id, approved_boundary_at) WHERE (status = 'approved'::text)",
  'certification.seller_certifications_market_id_pending_idx':
    'CREATE INDEX seller_certifications_market_id_pending_idx ON certification.seller_certifications USING btree (market_id, status_changed_at, id) WHERE (pending_submission_id IS NOT NULL)',
  'certification.seller_certifications_market_id_seller_id_type_id_open_key':
    "CREATE UNIQUE INDEX seller_certifications_market_id_seller_id_type_id_open_key ON certification.seller_certifications USING btree (market_id, seller_id, type_id) WHERE (status <> ALL (ARRAY['declined'::text, 'revoked'::text]))",
  // Customers (package 5b): one open (pending or executing) deletion request per account, and the
  // executor's due query (pending, by date) and stale-claim query (executing, by claim time).
  'customers.account_deletion_requests_one_open_idx':
    "CREATE UNIQUE INDEX account_deletion_requests_one_open_idx ON customers.account_deletion_requests USING btree (market_id, account_id) WHERE (status = ANY (ARRAY['pending'::text, 'executing'::text]))",
  'customers.account_deletion_requests_market_id_scheduled_for_pending_idx':
    "CREATE INDEX account_deletion_requests_market_id_scheduled_for_pending_idx ON customers.account_deletion_requests USING btree (market_id, scheduled_for, id) WHERE (status = 'pending'::text)",
  'customers.account_deletion_requests_market_id_claimed_at_executing_idx':
    "CREATE INDEX account_deletion_requests_market_id_claimed_at_executing_idx ON customers.account_deletion_requests USING btree (market_id, claimed_at, id) WHERE (status = 'executing'::text)",
  // Customers management phase 2b: the tombstone of a customer whose erasure completed.
  'customers.account_deletion_requests_completed_idx':
    "CREATE INDEX account_deletion_requests_completed_idx ON customers.account_deletion_requests USING btree (market_id, account_id) WHERE (status = 'completed'::text)",
  'commission_payouts.dispute_decisions_first_key':
    'CREATE UNIQUE INDEX dispute_decisions_first_key ON commission_payouts.dispute_decisions USING btree (market_id, dispute_id, seller_order_id) WHERE (supersedes IS NULL)',
  'commission_payouts.dispute_decisions_reversal_key':
    'CREATE UNIQUE INDEX dispute_decisions_reversal_key ON commission_payouts.dispute_decisions USING btree (market_id, supersedes) WHERE (supersedes IS NOT NULL)',
  // Marketing 3.6: a shop's live commission rewards, its lower rates one after the other, and the
  // holds the sweep still has to settle.
  'commission_payouts.commission_invoice_tasks_pending_idx':
    "CREATE INDEX commission_invoice_tasks_pending_idx ON commission_payouts.commission_invoice_tasks USING btree (market_id, next_attempt_at, payout_id) WHERE (state = 'pending'::text)",
  'commission_payouts.commission_return_tasks_pending_idx':
    "CREATE INDEX commission_return_tasks_pending_idx ON commission_payouts.commission_return_tasks USING btree (market_id, next_attempt_at, refund_id) WHERE (state = 'pending'::text)",
  'commission_payouts.commission_return_tasks_pending_seller_idx':
    "CREATE INDEX commission_return_tasks_pending_seller_idx ON commission_payouts.commission_return_tasks USING btree (market_id, seller_id, created_at, refund_id) WHERE (state = 'pending'::text)",
  'commission_payouts.commission_reward_holds_open_idx':
    "CREATE INDEX commission_reward_holds_open_idx ON commission_payouts.commission_reward_holds USING btree (market_id, order_id, held_at) WHERE (status = 'HELD'::text)",
  'commission_payouts.commission_rewards_live_idx':
    'CREATE INDEX commission_rewards_live_idx ON commission_payouts.commission_rewards USING btree (market_id, seller_id, ends_at) WHERE (cancelled_at IS NULL)',
  'commission_payouts.commission_rewards_rate_period_excl':
    "CREATE INDEX commission_rewards_rate_period_excl ON commission_payouts.commission_rewards USING gist (market_id, seller_id, tstzrange(starts_at, ends_at, '[)'::text)) WHERE ((kind = 'RATE'::text) AND (cancelled_at IS NULL))",
  // Marketing plan PR 3.6: the cost of the rewards reads only the rows with a reward.
  'commission_payouts.ledger_entries_market_id_occurred_at_reward_idx':
    'CREATE INDEX ledger_entries_market_id_occurred_at_reward_idx ON commission_payouts.ledger_entries USING btree (market_id, occurred_at) WHERE (reward_amount IS NOT NULL)',
  // Customers 4b follow-up: the seller's savings by month read only the rows with a saving.
  'commission_payouts.ledger_entries_market_id_seller_id_occurred_at_saving_idx':
    'CREATE INDEX ledger_entries_market_id_seller_id_occurred_at_saving_idx ON commission_payouts.ledger_entries USING btree (market_id, seller_id, occurred_at) WHERE (saved_amount IS NOT NULL)',
  // ADR-0077: one first version of a commission setting, one uncancelled follower of a version.
  'commission_payouts.market_commission_versions_first_key':
    'CREATE UNIQUE INDEX market_commission_versions_first_key ON commission_payouts.market_commission_versions USING btree (market_id, setting) WHERE (starts_at IS NULL)',
  // Commission settings PR 8: one first version per category, one live follower per version.
  'commission_payouts.category_difference_versions_first_key':
    'CREATE UNIQUE INDEX category_difference_versions_first_key ON commission_payouts.category_difference_versions USING btree (market_id, category_id) WHERE (starts_at IS NULL)',
  'commission_payouts.category_difference_versions_supersedes_key':
    'CREATE UNIQUE INDEX category_difference_versions_supersedes_key ON commission_payouts.category_difference_versions USING btree (supersedes_id) WHERE (cancelled_at IS NULL)',
  'commission_payouts.market_commission_versions_supersedes_key':
    'CREATE UNIQUE INDEX market_commission_versions_supersedes_key ON commission_payouts.market_commission_versions USING btree (supersedes_id) WHERE (cancelled_at IS NULL)',
  // Accounting 1.3: the nightly money check.
  'commission_payouts.money_check_differences_found_key':
    'CREATE UNIQUE INDEX money_check_differences_found_key ON commission_payouts.money_check_differences USING btree (market_id, check_name, subject_ref, subject_type, kind, provider_ref, ours_minor, ours_currency, ours_state, stripe_minor, stripe_currency, stripe_state) NULLS NOT DISTINCT WHERE (gone_at IS NULL)',
  'commission_payouts.money_check_differences_live_key':
    'CREATE UNIQUE INDEX money_check_differences_live_key ON commission_payouts.money_check_differences USING btree (market_id, check_name, subject_ref, subject_type, kind, provider_ref) NULLS NOT DISTINCT WHERE ((gone_at IS NULL) AND (closed_at IS NULL))',
  'commission_payouts.money_check_differences_market_id_last_found_at_live_idx':
    'CREATE INDEX money_check_differences_market_id_last_found_at_live_idx ON commission_payouts.money_check_differences USING btree (market_id, last_found_at, id) WHERE ((gone_at IS NULL) AND (closed_at IS NULL))',
  'commission_payouts.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON commission_payouts.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'commission_payouts.payout_holds_active_seller_idx':
    'CREATE INDEX payout_holds_active_seller_idx ON commission_payouts.payout_holds USING btree (market_id, seller_id) WHERE (released_at IS NULL)',
  'commission_payouts.payout_holds_system_source_key':
    "CREATE UNIQUE INDEX payout_holds_system_source_key ON commission_payouts.payout_holds USING btree (market_id, reason, source_ref, seller_id, seller_order_id) NULLS NOT DISTINCT WHERE (origin = 'system'::text)",
  'commission_payouts.payout_holds_active_seller_order_idx':
    'CREATE INDEX payout_holds_active_seller_order_idx ON commission_payouts.payout_holds USING btree (market_id, seller_order_id) WHERE ((released_at IS NULL) AND (seller_order_id IS NOT NULL))',
  'commission_payouts.payout_items_market_id_seller_id_unfreed_idx':
    'CREATE INDEX payout_items_market_id_seller_id_unfreed_idx ON commission_payouts.payout_items USING btree (market_id, seller_id) WHERE (freed_at IS NULL)',
  'commission_payouts.payout_items_market_id_seller_order_id_unfreed_key':
    'CREATE UNIQUE INDEX payout_items_market_id_seller_order_id_unfreed_key ON commission_payouts.payout_items USING btree (market_id, seller_order_id) WHERE (freed_at IS NULL)',
  // Accounting 1.2: what a seller owes from late transfers, and one posting for each transfer.
  'commission_payouts.payout_postings_market_id_seller_id_late_idx':
    "CREATE INDEX payout_postings_market_id_seller_id_late_idx ON commission_payouts.payout_postings USING btree (market_id, seller_id) INCLUDE (currency, receivable_minor) WHERE (kind = ANY (ARRAY['transfer-after-abandon'::text, 'late-transfer-returned'::text]))",
  'commission_payouts.payout_postings_market_id_transfer_execution_id_key':
    "CREATE UNIQUE INDEX payout_postings_market_id_transfer_execution_id_key ON commission_payouts.payout_postings USING btree (market_id, transfer_execution_id) WHERE (kind = ANY (ARRAY['transfer-settled'::text, 'transfer-after-abandon'::text]))",
  'commission_payouts.payouts_market_id_open_idx':
    "CREATE INDEX payouts_market_id_open_idx ON commission_payouts.payouts USING btree (market_id, state, state_changed_at, id) WHERE (state = ANY (ARRAY['pending'::text, 'awaiting-approval'::text, 'approved'::text, 'instructing'::text, 'instructed'::text]))",
  'commission_payouts.payouts_market_id_seller_id_live_key':
    "CREATE UNIQUE INDEX payouts_market_id_seller_id_live_key ON commission_payouts.payouts USING btree (market_id, seller_id) WHERE (state = ANY (ARRAY['pending'::text, 'awaiting-approval'::text, 'approved'::text, 'instructing'::text]))",
  // Accounting 0.4: the parts of a payout above the limit per transfer.
  'commission_payouts.payouts_market_id_seller_id_queued_tail_key':
    "CREATE UNIQUE INDEX payouts_market_id_seller_id_queued_tail_key ON commission_payouts.payouts USING btree (market_id, seller_id) WHERE ((state = 'queued'::text) AND (part_no = part_count))",
  'commission_payouts.payouts_market_id_split_id_part_no_key':
    'CREATE UNIQUE INDEX payouts_market_id_split_id_part_no_key ON commission_payouts.payouts USING btree (market_id, split_id, part_no) WHERE (split_id IS NOT NULL)',
  'commission_payouts.payouts_market_id_voided_parts_idx':
    "CREATE INDEX payouts_market_id_voided_parts_idx ON commission_payouts.payouts USING btree (market_id, state_changed_at, id) WHERE ((state = 'voided'::text) AND (split_id IS NOT NULL))",
  // Commission settings PR 3: one first version per seller and setting, one uncancelled follower.
  'commission_payouts.seller_setting_versions_first_key':
    'CREATE UNIQUE INDEX seller_setting_versions_first_key ON commission_payouts.seller_setting_versions USING btree (market_id, seller_id, setting) WHERE (starts_at IS NULL)',
  'commission_payouts.seller_setting_versions_supersedes_key':
    'CREATE UNIQUE INDEX seller_setting_versions_supersedes_key ON commission_payouts.seller_setting_versions USING btree (supersedes_id) WHERE (cancelled_at IS NULL)',
  'commission_payouts.payouts_market_id_transfer_execution_id_key':
    'CREATE UNIQUE INDEX payouts_market_id_transfer_execution_id_key ON commission_payouts.payouts USING btree (market_id, transfer_execution_id) WHERE (transfer_execution_id IS NOT NULL)',
  'customers.addresses_one_default_key':
    'CREATE UNIQUE INDEX addresses_one_default_key ON customers.addresses USING btree (market_id, account_id) WHERE is_default',
  'customers.customer_directory_email_prefix_idx':
    "CREATE INDEX customer_directory_email_prefix_idx ON customers.customer_directory USING btree (market_id, email_lower text_pattern_ops) WHERE (email_lower <> ''::text)",
  'customers.saved_filters_shared_name_key':
    "CREATE UNIQUE INDEX saved_filters_shared_name_key ON customers.saved_filters USING btree (market_id, list_key, lower(name)) WHERE (visibility = 'everyone'::text)",
  // Customers phase 4a: the rejected or flagged attributions an admin reviews, and one live invite
  // link per seller.
  'customers.seller_attributions_market_id_suspicious_idx':
    "CREATE INDEX seller_attributions_market_id_suspicious_idx ON customers.seller_attributions USING btree (market_id, attributed_at DESC, account_id DESC) WHERE ((status = 'rejected'::text) OR (flags <> '{}'::text[]))",
  'customers.seller_invite_links_one_live_per_seller_key':
    'CREATE UNIQUE INDEX seller_invite_links_one_live_per_seller_key ON customers.seller_invite_links USING btree (market_id, seller_id) WHERE (revoked_at IS NULL)',
  'identity.accounts_market_id_pending_email_requested_at_idx':
    'CREATE INDEX accounts_market_id_pending_email_requested_at_idx ON identity.accounts USING btree (market_id, pending_email_requested_at) WHERE (pending_email_requested_at IS NOT NULL)',
  'identity.accounts_market_id_signed_up_at_unverified_idx':
    'CREATE INDEX accounts_market_id_signed_up_at_unverified_idx ON identity.accounts USING btree (market_id, signed_up_at) WHERE (email_verified_at IS NULL)',
  'identity.acting_sessions_one_open_per_admin_key':
    'CREATE UNIQUE INDEX acting_sessions_one_open_per_admin_key ON identity.acting_sessions USING btree (market_id, admin_account_id) WHERE (ended_at IS NULL)',
  'identity.email_marks_account_idx':
    'CREATE INDEX email_marks_account_idx ON identity.email_marks USING btree (market_id, account_id) WHERE (account_id IS NOT NULL)',
  'identity.email_marks_expires_idx':
    'CREATE INDEX email_marks_expires_idx ON identity.email_marks USING btree (market_id, key_version, expires_at) WHERE (expires_at IS NOT NULL)',
  'identity.email_marks_hmac_idx':
    'CREATE INDEX email_marks_hmac_idx ON identity.email_marks USING btree (market_id, email_hmac) WHERE (expires_at IS NOT NULL)',
  'identity.invitations_market_id_email_pending_platform_key':
    "CREATE UNIQUE INDEX invitations_market_id_email_pending_platform_key ON identity.invitations USING btree (market_id, email_normalized) WHERE ((state = 'pending'::text) AND (seller_id IS NULL) AND (kind = 'admin'::text))",
  // ADR-0045 decision 2: one pending agent invitation per Market and address.
  'identity.invitations_market_id_email_agent_pending_key':
    "CREATE UNIQUE INDEX invitations_market_id_email_agent_pending_key ON identity.invitations USING btree (market_id, email_normalized) WHERE ((state = 'pending'::text) AND (kind = 'agent'::text))",
  'identity.invitations_market_id_email_seller_owner_pending_key':
    "CREATE UNIQUE INDEX invitations_market_id_email_seller_owner_pending_key ON identity.invitations USING btree (market_id, email_normalized) WHERE ((kind = 'seller-owner'::text) AND (state = 'pending'::text))",
  'identity.invitations_market_id_seller_id_email_pending_key':
    "CREATE UNIQUE INDEX invitations_market_id_seller_id_email_pending_key ON identity.invitations USING btree (market_id, seller_id, email_normalized) WHERE ((state = 'pending'::text) AND (seller_id IS NOT NULL))",
  'identity.invitations_market_id_seller_id_owner_pending_key':
    "CREATE UNIQUE INDEX invitations_market_id_seller_id_owner_pending_key ON identity.invitations USING btree (market_id, seller_id) WHERE ((kind = 'seller-owner'::text) AND (state = 'pending'::text))",
  'identity.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON identity.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'identity.roles_market_id_name_platform_custom_key':
    "CREATE UNIQUE INDEX roles_market_id_name_platform_custom_key ON identity.roles USING btree (market_id, name_normalized) WHERE ((kind = 'custom'::text) AND (scope = 'platform'::text))",
  'identity.roles_market_id_scope_system_key':
    "CREATE UNIQUE INDEX roles_market_id_scope_system_key ON identity.roles USING btree (market_id, scope) WHERE (kind = 'system'::text)",
  'identity.roles_market_id_seller_id_name_custom_key':
    "CREATE UNIQUE INDEX roles_market_id_seller_id_name_custom_key ON identity.roles USING btree (market_id, seller_id, name_normalized) WHERE ((kind = 'custom'::text) AND (seller_id IS NOT NULL))",
  'identity.seller_memberships_market_id_account_id_active_key':
    "CREATE UNIQUE INDEX seller_memberships_market_id_account_id_active_key ON identity.seller_memberships USING btree (market_id, account_id) WHERE (state = 'active'::text)",
  'identity.sessions_market_id_seller_id_seller_idx':
    'CREATE INDEX sessions_market_id_seller_id_seller_idx ON identity.sessions USING btree (market_id, seller_id) WHERE (seller_id IS NOT NULL)',
  'inventory.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON inventory.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'inventory.reservations_market_id_expires_at_active_idx':
    "CREATE INDEX reservations_market_id_expires_at_active_idx ON inventory.reservations USING btree (market_id, expires_at) WHERE (status = 'active'::text)",
  'inventory.reservations_market_id_status_changed_at_terminal_idx':
    "CREATE INDEX reservations_market_id_status_changed_at_terminal_idx ON inventory.reservations USING btree (market_id, status_changed_at) WHERE (status = ANY (ARRAY['released'::text, 'expired'::text]))",
  'inventory.reservations_market_id_holder_account_id_active_key':
    "CREATE UNIQUE INDEX reservations_market_id_holder_account_id_active_key ON inventory.reservations USING btree (market_id, holder_account_id) WHERE (status = 'active'::text)",
  'inventory.reservations_market_id_holder_terminal_idx':
    "CREATE INDEX reservations_market_id_holder_terminal_idx ON inventory.reservations USING btree (market_id, holder_account_id, status_changed_at) WHERE (status = ANY (ARRAY['released'::text, 'expired'::text]))",
  'inventory.retirements_market_id_offer_id_offer_key':
    "CREATE UNIQUE INDEX retirements_market_id_offer_id_offer_key ON inventory.retirements USING btree (market_id, offer_id) WHERE (scope = 'offer'::text)",
  'inventory.retirements_market_id_variant_id_variant_key':
    "CREATE UNIQUE INDEX retirements_market_id_variant_id_variant_key ON inventory.retirements USING btree (market_id, variant_id) WHERE (scope = 'variant'::text)",
  'inventory.sources_market_id_seller_id_default_key':
    'CREATE UNIQUE INDEX sources_market_id_seller_id_default_key ON inventory.sources USING btree (market_id, seller_id) WHERE is_default',
  'inventory.stock_items_market_id_variant_id_active_idx':
    'CREATE INDEX stock_items_market_id_variant_id_active_idx ON inventory.stock_items USING btree (market_id, variant_id) WHERE (retired_at IS NULL)',
  // Tax 3.1: the invoices still to be issued, the longest due first.
  'ordering.adjustment_note_tasks_pending_idx':
    "CREATE INDEX adjustment_note_tasks_pending_idx ON ordering.adjustment_note_tasks USING btree (market_id, next_attempt_at, refund_id) WHERE (state = 'pending'::text)",
  'ordering.invoice_tasks_pending_idx':
    "CREATE INDEX invoice_tasks_pending_idx ON ordering.invoice_tasks USING btree (market_id, next_attempt_at, seller_order_id) WHERE (state = 'pending'::text)",
  // Phase 5 package 5: the worker's queue of seller orders the ledger has not recorded yet,
  // least-failed first.
  'ordering.seller_orders_unrecorded_ledger_idx':
    "CREATE INDEX seller_orders_unrecorded_ledger_idx ON ordering.seller_orders USING btree (market_id, ledger_attempts, order_id) WHERE (ledger_state = 'pending'::text)",
  // Seller health: the nightly feed reads the seller's orders marked ready in a few days.
  'ordering.seller_orders_seller_ready_at_idx':
    'CREATE INDEX seller_orders_seller_ready_at_idx ON ordering.seller_orders USING btree (market_id, seller_id, ready_at) WHERE (ready_at IS NOT NULL)',
  // Phase 5 package 4: the worker's queue of shipments inventory has not recorded yet.
  'ordering.seller_orders_unrecorded_shipments_idx':
    "CREATE INDEX seller_orders_unrecorded_shipments_idx ON ordering.seller_orders USING btree (market_id, shipped_at) WHERE ((inventory_recorded_at IS NULL) AND (fulfilment <> 'to-ship'::text))",
  // Personalization 1d-2: the bought-together rebuild pages confirmed orders by time.
  // Members of plans: one open level per plan and one open admin grant per program.
  'memberships.member_sources_one_open_grant_idx':
    "CREATE UNIQUE INDEX member_sources_one_open_grant_idx ON memberships.member_sources USING btree (market_id, member_id, program_id) WHERE ((ended_at IS NULL) AND ((kind)::text = 'admin'::text))",
  'memberships.member_sources_one_open_level_idx':
    "CREATE UNIQUE INDEX member_sources_one_open_level_idx ON memberships.member_sources USING btree (market_id, member_id, program_id, plan_id) WHERE ((ended_at IS NULL) AND ((kind)::text = 'orders'::text))",
  // Memberships M1: the open overrides of a Market, by when they end.
  'memberships.overrides_market_id_ends_at_open_idx':
    'CREATE INDEX overrides_market_id_ends_at_open_idx ON memberships.overrides USING btree (market_id, ends_at) WHERE (ended_at IS NULL)',
  // The plan builder (ADR-0063): one draft per plan and one live default plan per program.
  'memberships.plan_schedules_one_open_idx':
    "CREATE UNIQUE INDEX plan_schedules_one_open_idx ON memberships.plan_schedules USING btree (market_id, plan_id) WHERE ((state)::text <> 'closed'::text)",
  'memberships.plan_versions_one_draft_idx':
    "CREATE UNIQUE INDEX plan_versions_one_draft_idx ON memberships.plan_versions USING btree (market_id, plan_id) WHERE ((state)::text = 'draft'::text)",
  'memberships.plans_one_live_default_idx':
    'CREATE UNIQUE INDEX plans_one_live_default_idx ON memberships.plans USING btree (market_id, program_id) WHERE (is_default AND (retired_at IS NULL))',
  // Notifications (offer queue backlog alert): at most one open alert per Market.
  'notifications.offer_queue_backlog_alerts_one_open_idx':
    'CREATE UNIQUE INDEX offer_queue_backlog_alerts_one_open_idx ON notifications.offer_queue_backlog_alerts USING btree (market_id) WHERE (cleared_at IS NULL)',
  // One open alert per Market and push service, so overlapping job runs raise it once.
  'notifications.push_delivery_alerts_one_open_idx':
    'CREATE UNIQUE INDEX push_delivery_alerts_one_open_idx ON notifications.push_delivery_alerts USING btree (market_id, service) WHERE (cleared_at IS NULL)',
  // Marketing 3.1b: the orders with store credit whose payment the worker finishes.
  'ordering.orders_market_id_credit_finish_at_id_idx':
    "CREATE INDEX orders_market_id_credit_finish_at_id_idx ON ordering.orders USING btree (market_id, credit_finish_at, id) WHERE ((status = 'pending-payment'::text) AND (credit_finish_at IS NOT NULL))",
  'ordering.orders_market_id_account_id_confirmed_idx':
    "CREATE INDEX orders_market_id_account_id_confirmed_idx ON ordering.orders USING btree (market_id, account_id) WHERE (status = 'confirmed'::text)",
  'ordering.orders_market_id_confirmed_at_id_idx':
    "CREATE INDEX orders_market_id_confirmed_at_id_idx ON ordering.orders USING btree (market_id, confirmed_at, id) WHERE (status = 'confirmed'::text)",
  // Ship-to retention (owner decision 2026-11-15): the daily purge pages cancelled orders that
  // still hold a sealed ship-to by cancellation time (its second phase).
  'ordering.orders_market_id_cancelled_at_id_ship_to_idx':
    "CREATE INDEX orders_market_id_cancelled_at_id_ship_to_idx ON ordering.orders USING btree (market_id, cancelled_at, id) WHERE ((status = 'cancelled'::text) AND (ship_to_ciphertext IS NOT NULL))",
  // Ship-to retention (owner decision 2026-11-15): the daily purge pages confirmed orders that
  // still hold a sealed ship-to by time; cleared orders leave the index.
  'ordering.orders_market_id_confirmed_at_id_ship_to_idx':
    "CREATE INDEX orders_market_id_confirmed_at_id_ship_to_idx ON ordering.orders USING btree (market_id, confirmed_at, id) WHERE ((status = 'confirmed'::text) AND (ship_to_ciphertext IS NOT NULL))",
  // The dashboard's count of orders whose payment failed (dashboards upgrade, phase 1).
  'ordering.orders_market_id_cancelled_at_failed_payment_idx':
    "CREATE INDEX orders_market_id_cancelled_at_failed_payment_idx ON ordering.orders USING btree (market_id, cancelled_at) WHERE ((status = 'cancelled'::text) AND (cancel_reason = ANY (ARRAY['payment-failed'::text, 'provider-failed'::text])))",
  // Phase 5 package 1: a Stripe session or payment intent belongs to one order.
  'ordering.orders_stripe_payment_intent_id_key':
    'CREATE UNIQUE INDEX orders_stripe_payment_intent_id_key ON ordering.orders USING btree (stripe_payment_intent_id) WHERE (stripe_payment_intent_id IS NOT NULL)',
  'ordering.orders_stripe_session_id_key':
    'CREATE UNIQUE INDEX orders_stripe_session_id_key ON ordering.orders USING btree (stripe_session_id) WHERE (stripe_session_id IS NOT NULL)',
  'ordering.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON ordering.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // The dashboard's count of failed webhooks (dashboards upgrade, phase 1): the events given up.
  // "This wasn't me" (HP-2): a transfer asks whether the seller has an open report.
  'payments.payout_account_change_reports_market_id_seller_id_open_idx':
    'CREATE INDEX payout_account_change_reports_market_id_seller_id_open_idx ON payments.payout_account_change_reports USING btree (market_id, seller_id) WHERE (resolved_at IS NULL)',
  // Stripe's other fees: one row per Stripe balance transaction.
  'payments.account_fees_provider_balance_txn_ref_key':
    "CREATE UNIQUE INDEX account_fees_provider_balance_txn_ref_key ON payments.account_fees USING btree (provider_balance_txn_ref) WHERE (provider_balance_txn_ref <> ''::text)",
  // The nightly money check reads the disputes whose money moved on a day.
  'payments.disputes_market_id_funds_reinstated_at_id_idx':
    'CREATE INDEX disputes_market_id_funds_reinstated_at_id_idx ON payments.disputes USING btree (market_id, funds_reinstated_at, id) WHERE funds_reinstated',
  'payments.disputes_market_id_funds_withdrawn_at_id_idx':
    'CREATE INDEX disputes_market_id_funds_withdrawn_at_id_idx ON payments.disputes USING btree (market_id, funds_withdrawn_at, id) WHERE funds_withdrawn',
  'payments.stripe_events_market_id_received_at_failed_idx':
    "CREATE INDEX stripe_events_market_id_received_at_failed_idx ON payments.stripe_events USING btree (market_id, received_at) WHERE (outcome = 'failed'::text)",
  // Accounting 1.5: the views Refused and Run again of the page Stripe events.
  'payments.stripe_events_market_id_received_at_rejected_idx':
    "CREATE INDEX stripe_events_market_id_received_at_rejected_idx ON payments.stripe_events USING btree (market_id, received_at, event_id) WHERE (outcome = 'rejected'::text)",
  'payments.stripe_events_market_id_received_at_rerun_idx':
    'CREATE INDEX stripe_events_market_id_received_at_rerun_idx ON payments.stripe_events USING btree (market_id, received_at, event_id) WHERE (attempts_base > 0)',
  // AI Gateway G7 (platform-ai.md section 10): a capability's newest "cap reached" record.
  'platform.ai_budget_counters_cap_reached_idx':
    'CREATE INDEX ai_budget_counters_cap_reached_idx ON platform.ai_budget_counters USING btree (market_id, scope_key, cap_reached_at) WHERE (cap_reached_at IS NOT NULL)',
  // AI Gateway G7b: the assistant's month of spend, read from the buyer chat's day counters.
  'platform.ai_budget_counters_capability_day_idx':
    "CREATE INDEX ai_budget_counters_capability_day_idx ON platform.ai_budget_counters USING btree (market_id, scope_key, period_start) WHERE (((scope)::text = 'capability'::text) AND ((period)::text = 'day'::text))",
  // AI Gateway G4c: one open evaluation run (queued or running) per model and Market.
  'platform.ai_evaluation_runs_one_open_key':
    "CREATE UNIQUE INDEX ai_evaluation_runs_one_open_key ON platform.ai_evaluation_runs USING btree (market_id, provider, family) WHERE ((status)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying])::text[]))",
  'platform.ai_evaluation_runs_open_requested_at_idx':
    "CREATE INDEX ai_evaluation_runs_open_requested_at_idx ON platform.ai_evaluation_runs USING btree (market_id, requested_at, id) WHERE ((status)::text = ANY ((ARRAY['queued'::character varying, 'running'::character varying])::text[]))",
  // Audit log 2.1: open findings by code, one open request and one running check per Market.
  'platform.audit_check_findings_market_id_code_open_idx':
    "CREATE INDEX audit_check_findings_market_id_code_open_idx ON platform.audit_check_findings USING btree (market_id, code) WHERE (state = 'open'::text)",
  'platform.audit_check_requests_market_id_open_key':
    'CREATE UNIQUE INDEX audit_check_requests_market_id_open_key ON platform.audit_check_requests USING btree (market_id) WHERE (closed_at IS NULL)',
  'platform.audit_check_runs_market_id_running_key':
    "CREATE UNIQUE INDEX audit_check_runs_market_id_running_key ON platform.audit_check_runs USING btree (market_id) WHERE (state = 'running'::text)",
  // Payments package 8a: the relay's claim index of payments' outbox.
  // Net revenue PR 1.3: the Stripe fees still to read.
  'payments.fee_reads_market_id_next_attempt_at_due_idx':
    "CREATE INDEX fee_reads_market_id_next_attempt_at_due_idx ON payments.fee_reads USING btree (market_id, next_attempt_at, subject_id) WHERE (state = 'pending'::text)",
  // Accounting 1.3: the nightly money check.
  'payments.transfer_executions_market_id_executed_at_id_idx':
    'CREATE INDEX transfer_executions_market_id_executed_at_id_idx ON payments.transfer_executions USING btree (market_id, executed_at, id) WHERE (executed_at IS NOT NULL)',
  'payments.transfer_executions_market_id_provider_transfer_ref_key':
    'CREATE UNIQUE INDEX transfer_executions_market_id_provider_transfer_ref_key ON payments.transfer_executions USING btree (market_id, provider_transfer_ref) WHERE (provider_transfer_ref IS NOT NULL)',
  'payments.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON payments.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // docs/design/data/ordering.md 3.12a: one pending refund per seller order, one Stripe refund
  // per refund, and the worker's read of pending refunds.
  // Accounting 1.3: the nightly money check.
  'ordering.refunds_market_id_settled_at_id_succeeded_idx':
    "CREATE INDEX refunds_market_id_settled_at_id_succeeded_idx ON ordering.refunds USING btree (market_id, settled_at, id) WHERE (state = 'succeeded'::text)",
  'ordering.refunds_one_pending_key':
    "CREATE UNIQUE INDEX refunds_one_pending_key ON ordering.refunds USING btree (market_id, seller_order_id) WHERE (state = 'pending'::text)",
  'ordering.refunds_pending_requested_at_idx':
    "CREATE INDEX refunds_pending_requested_at_idx ON ordering.refunds USING btree (market_id, requested_at, id) WHERE (state = 'pending'::text)",
  'ordering.refunds_stripe_refund_id_key':
    'CREATE UNIQUE INDEX refunds_stripe_refund_id_key ON ordering.refunds USING btree (stripe_refund_id) WHERE (stripe_refund_id IS NOT NULL)',
  // ordering.md 3.12c: the seller refund caps' window sum, and one default and one own cap.
  'ordering.refunds_market_id_seller_id_requested_at_idx':
    "CREATE INDEX refunds_market_id_seller_id_requested_at_idx ON ordering.refunds USING btree (market_id, seller_id, requested_at) INCLUDE (gross_amount) WHERE ((actor_population = 'seller'::text) AND (reason = 'item-unavailable'::text) AND (state <> 'failed'::text))",
  'ordering.refunds_unrecorded_ledger_idx':
    "CREATE INDEX refunds_unrecorded_ledger_idx ON ordering.refunds USING btree (market_id, ledger_attempts, requested_at, id) WHERE ((state = 'succeeded'::text) AND (ledger_recorded_at IS NULL))",
  // The admin Orders list queues (Fulfilment phase 2): orders by the derived deadline columns.
  'ordering.orders_market_id_next_accept_by_id_idx':
    'CREATE INDEX orders_market_id_next_accept_by_id_idx ON ordering.orders USING btree (market_id, next_accept_by, id) WHERE (next_accept_by IS NOT NULL)',
  'ordering.orders_market_id_oldest_pickup_ready_at_id_idx':
    'CREATE INDEX orders_market_id_oldest_pickup_ready_at_id_idx ON ordering.orders USING btree (market_id, oldest_pickup_ready_at, id) WHERE (oldest_pickup_ready_at IS NOT NULL)',
  // The acceptance deadline job (seller accept flow, phase 2): seller orders waiting for an answer.
  'ordering.seller_orders_market_id_accept_by_open_idx':
    'CREATE INDEX seller_orders_market_id_accept_by_open_idx ON ordering.seller_orders USING btree (market_id, accept_by) WHERE ((accept_by IS NOT NULL) AND (accepted_at IS NULL) AND (cancelled_at IS NULL))',
  'ordering.seller_orders_market_id_accepted_at_open_idx':
    "CREATE INDEX seller_orders_market_id_accepted_at_open_idx ON ordering.seller_orders USING btree (market_id, accepted_at) WHERE ((accepted_at IS NOT NULL) AND (ready_at IS NULL) AND (cancelled_at IS NULL) AND (fulfilment = 'to-ship'::text))",
  // The pickup deadline job (seller accept flow, phase 2, part B2): ready pickups not collected yet.
  'ordering.seller_orders_market_id_fallback_over_cap_idx':
    'CREATE INDEX seller_orders_market_id_fallback_over_cap_idx ON ordering.seller_orders USING btree (market_id, paid_at) WHERE (fallback_over_cap_at IS NOT NULL)',
  'ordering.seller_orders_market_id_pickup_ready_open_idx':
    "CREATE INDEX seller_orders_market_id_pickup_ready_open_idx ON ordering.seller_orders USING btree (market_id, ready_at) WHERE ((delivery_method = 'pickup'::text) AND (ready_at IS NOT NULL) AND (cancelled_at IS NULL) AND (fulfilment = 'to-ship'::text))",
  // The same two jobs on the stored deadlines (ADR-0064, seller panel upgrade PR 1.3).
  'ordering.seller_orders_market_id_ready_deadline_open_idx':
    "CREATE INDEX seller_orders_market_id_ready_deadline_open_idx ON ordering.seller_orders USING btree (market_id, ready_deadline_at) WHERE ((ready_deadline_at IS NOT NULL) AND (ready_at IS NULL) AND (cancelled_at IS NULL) AND (fulfilment = 'to-ship'::text))",
  'ordering.seller_orders_market_id_collect_deadline_open_idx':
    "CREATE INDEX seller_orders_market_id_collect_deadline_open_idx ON ordering.seller_orders USING btree (market_id, collect_deadline_at) WHERE ((collect_deadline_at IS NOT NULL) AND (cancelled_at IS NULL) AND (fulfilment = 'to-ship'::text))",
  // The dashboard's Orders in progress: paid parts still to ship, and those on their way.
  'ordering.seller_orders_market_id_open_to_ship_idx':
    "CREATE INDEX seller_orders_market_id_open_to_ship_idx ON ordering.seller_orders USING btree (market_id, order_id) INCLUDE (accepted_at, ready_at, delivery_method) WHERE ((fulfilment = 'to-ship'::text) AND (paid_at IS NOT NULL) AND (cancelled_at IS NULL) AND (refunded_in_full = false))",
  'ordering.seller_orders_market_id_shipped_idx':
    "CREATE INDEX seller_orders_market_id_shipped_idx ON ordering.seller_orders USING btree (market_id, order_id) WHERE ((fulfilment = 'shipped'::text) AND (paid_at IS NOT NULL))",
  // The admin Shipments and Invoices lists: paid seller orders, and the to-ship working tabs.
  'ordering.seller_orders_market_id_paid_at_id_idx':
    'CREATE INDEX seller_orders_market_id_paid_at_id_idx ON ordering.seller_orders USING btree (market_id, paid_at DESC, id DESC) WHERE (paid_at IS NOT NULL)',
  'ordering.seller_orders_market_id_to_ship_paid_at_idx':
    "CREATE INDEX seller_orders_market_id_to_ship_paid_at_idx ON ordering.seller_orders USING btree (market_id, paid_at DESC, id DESC) WHERE ((fulfilment = 'to-ship'::text) AND (paid_at IS NOT NULL))",
  // The dashboard's late-delivery count: the open scheduled orders, on their window end.
  'ordering.seller_orders_market_id_scheduled_open_window_end_idx':
    "CREATE INDEX seller_orders_market_id_scheduled_open_window_end_idx ON ordering.seller_orders USING btree (market_id, delivery_window_end) WHERE ((delivery_method = 'scheduled'::text) AND (fulfilment <> 'delivered'::text) AND (paid_at IS NOT NULL) AND (refunded_in_full = false))",
  // The dashboard's seller tasks (dashboards upgrade, phase 1, PR 6): one seller's open paid orders.
  'ordering.seller_orders_market_id_seller_id_open_idx':
    "CREATE INDEX seller_orders_market_id_seller_id_open_idx ON ordering.seller_orders USING btree (market_id, seller_id) WHERE ((fulfilment <> 'delivered'::text) AND (paid_at IS NOT NULL) AND (refunded_in_full = false))",
  // The worker's queue of cancelled seller orders whose stock is not released yet (BUG-017).
  // The buyer club's backfill and daily compare walk the delivered seller orders by time.
  'ordering.seller_orders_market_id_delivered_at_id_idx':
    'CREATE INDEX seller_orders_market_id_delivered_at_id_idx ON ordering.seller_orders USING btree (market_id, delivered_at, id) WHERE (delivered_at IS NOT NULL)',
  'ordering.seller_orders_market_id_stock_to_release_idx':
    'CREATE INDEX seller_orders_market_id_stock_to_release_idx ON ordering.seller_orders USING btree (market_id, cancelled_at) WHERE ((cancelled_at IS NOT NULL) AND (stock_released_at IS NULL))',
  'ordering.seller_refund_limits_default_key':
    'CREATE UNIQUE INDEX seller_refund_limits_default_key ON ordering.seller_refund_limits USING btree (market_id) WHERE (seller_id IS NULL)',
  'ordering.seller_refund_limits_seller_key':
    'CREATE UNIQUE INDEX seller_refund_limits_seller_key ON ordering.seller_refund_limits USING btree (market_id, seller_id) WHERE (seller_id IS NOT NULL)',
  // docs/design/data/pricing.md 3.1 and 3.3: the relay's claim, one pending regular record per
  // series, and the partial GiST index behind the no-overlap exclusion constraint (below).
  'pricing.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON pricing.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'pricing.regular_price_records_effective_period_excl':
    "CREATE INDEX regular_price_records_effective_period_excl ON pricing.regular_price_records USING gist (market_id, series_id, tstzrange(effective_from, effective_to, '[)'::text)) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text]))",
  'pricing.first_price_checks_market_id_product_id_variant_id_pending_idx':
    "CREATE INDEX first_price_checks_market_id_product_id_variant_id_pending_idx ON pricing.first_price_checks USING btree (market_id, product_id, variant_id, checked_at, record_id) WHERE ((rechecked_at IS NULL) AND (outcome = ANY (ARRAY['no-reference'::text, 'reference-unavailable'::text])))",
  'pricing.regular_price_records_market_id_submitted_at_id_pending_idx':
    "CREATE INDEX regular_price_records_market_id_submitted_at_id_pending_idx ON pricing.regular_price_records USING btree (market_id, submitted_at, id) WHERE (status = 'pending-review'::text)",
  'pricing.regular_price_records_market_id_series_id_pending_key':
    "CREATE UNIQUE INDEX regular_price_records_market_id_series_id_pending_key ON pricing.regular_price_records USING btree (market_id, series_id) WHERE (status = 'pending-review'::text)",
  // The prices in force since an instant (`findInForceSince`), here and for special prices.
  'pricing.regular_price_records_market_id_series_id_effective_to_live_idx':
    "CREATE INDEX regular_price_records_market_id_series_id_effective_to_live_idx ON pricing.regular_price_records USING btree (market_id, series_id, effective_to) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text]))",
  // Special price records (slice 5): the same three kinds of index as for regular records.
  'pricing.special_price_records_effective_period_excl':
    "CREATE INDEX special_price_records_effective_period_excl ON pricing.special_price_records USING gist (market_id, series_id, tstzrange(effective_from, GREATEST(effective_from, LEAST(ends_at, COALESCE(withdrawn_at, 'infinity'::timestamp with time zone))), '[)'::text)) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text, 'withdrawn'::text]))",
  'pricing.special_price_records_market_id_effective_from_live_idx':
    "CREATE INDEX special_price_records_market_id_effective_from_live_idx ON pricing.special_price_records USING btree (market_id, effective_from) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text, 'withdrawn'::text]))",
  'pricing.special_price_records_market_id_ends_at_live_idx':
    "CREATE INDEX special_price_records_market_id_ends_at_live_idx ON pricing.special_price_records USING btree (market_id, ends_at) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text]))",
  'pricing.special_price_records_market_id_series_id_ends_at_live_idx':
    "CREATE INDEX special_price_records_market_id_series_id_ends_at_live_idx ON pricing.special_price_records USING btree (market_id, series_id, ends_at) WHERE (status = ANY (ARRAY['accepted'::text, 'approved'::text, 'withdrawn'::text]))",
  'pricing.special_price_records_market_id_submitted_at_id_pending_idx':
    "CREATE INDEX special_price_records_market_id_submitted_at_id_pending_idx ON pricing.special_price_records USING btree (market_id, submitted_at, id) WHERE (status = 'pending-review'::text)",
  'pricing.special_price_records_market_id_series_id_pending_key':
    "CREATE UNIQUE INDEX special_price_records_market_id_series_id_pending_key ON pricing.special_price_records USING btree (market_id, series_id) WHERE (status = 'pending-review'::text)",
  // Customers phase 4c: the cashback the grant job pays after its seller order's payout release.
  'promotions.credit_issuances_pending_cashback_idx':
    "CREATE INDEX credit_issuances_pending_cashback_idx ON promotions.credit_issuances USING btree (market_id, created_at, id) WHERE ((status = 'PENDING'::text) AND (kind = 'CASHBACK'::text))",
  // Marketing PR 3.3: what a month's rewarded referrals cost, and the referral credits left waiting.
  'promotions.credit_issuances_pending_referral_idx':
    "CREATE INDEX credit_issuances_pending_referral_idx ON promotions.credit_issuances USING btree (market_id, created_at, id) WHERE ((status = 'PENDING'::text) AND (source_kind = 'REFERRAL'::text))",
  // ... and the search by order and the filter by hold reason of the admin list.
  'promotions.referrals_ever_held_idx':
    'CREATE INDEX referrals_ever_held_idx ON promotions.referrals USING btree (market_id, held_at, id) WHERE (held_at IS NOT NULL)',
  'promotions.referrals_qualifying_order_idx':
    'CREATE INDEX referrals_qualifying_order_idx ON promotions.referrals USING btree (market_id, qualifying_order_id) WHERE (qualifying_order_id IS NOT NULL)',
  'promotions.referrals_month_cost_idx':
    "CREATE INDEX referrals_month_cost_idx ON promotions.referrals USING btree (market_id, promotion_id, decided_at) INCLUDE (cost_minor) WHERE (status = 'QUALIFIED'::text)",
  // SOC package 2 (docs/design/data/security.md 2): one live alert per rule and key.
  'security.alerts_market_id_rule_key_type_key_value_live_key':
    "CREATE UNIQUE INDEX alerts_market_id_rule_key_type_key_value_live_key ON security.alerts USING btree (market_id, rule, key_type, key_value) WHERE ((state)::text <> 'resolved'::text)",
  // docs/design/data/sellers.md 3.2 and 9.5 (slice 5, section 22): one pending and one live
  // approved revision per file, and the reviewer queue by kind and age.
  // Seller health requests: one pending request per seller, and the pick-up order of the job.
  'search.offer_variant_documents_gtin_idx':
    'CREATE INDEX offer_variant_documents_gtin_idx ON search.offer_variant_documents USING btree (market_id, gtin) WHERE (gtin IS NOT NULL)',
  'sellers.seller_health_requests_market_id_requested_at_pending_idx':
    "CREATE INDEX seller_health_requests_market_id_requested_at_pending_idx ON sellers.seller_health_requests USING btree (market_id, requested_at) WHERE (status = 'pending'::text)",
  'sellers.seller_health_requests_market_id_seller_id_pending_key':
    "CREATE UNIQUE INDEX seller_health_requests_market_id_seller_id_pending_key ON sellers.seller_health_requests USING btree (market_id, seller_id) WHERE (status = 'pending'::text)",
  'sellers.business_file_revisions_market_id_seller_id_approved_key':
    "CREATE UNIQUE INDEX business_file_revisions_market_id_seller_id_approved_key ON sellers.business_file_revisions USING btree (market_id, seller_id) WHERE (status = 'approved'::text)",
  'sellers.business_file_revisions_market_id_seller_id_pending_key':
    "CREATE UNIQUE INDEX business_file_revisions_market_id_seller_id_pending_key ON sellers.business_file_revisions USING btree (market_id, seller_id) WHERE (status = 'pending'::text)",
  'sellers.area_waiting_entries_confirmed_email_key':
    'CREATE UNIQUE INDEX area_waiting_entries_confirmed_email_key ON sellers.area_waiting_entries USING btree (market_id, email_index) WHERE (confirmed_at IS NOT NULL)',
  'sellers.area_waiting_entries_confirmed_postcode_idx':
    'CREATE INDEX area_waiting_entries_confirmed_postcode_idx ON sellers.area_waiting_entries USING btree (market_id, postcode) WHERE (confirmed_at IS NOT NULL)',
  'sellers.business_file_revisions_market_id_kind_created_at_pending_idx':
    "CREATE INDEX business_file_revisions_market_id_kind_created_at_pending_idx ON sellers.business_file_revisions USING btree (market_id, kind, created_at, id) WHERE (status = 'pending'::text)",
  // ADR-0064 (docs/design/data/sellers.md 3.15): one open busy time or pause and one open closing.
  'sellers.store_status_periods_market_id_seller_id_closed_key':
    "CREATE UNIQUE INDEX store_status_periods_market_id_seller_id_closed_key ON sellers.store_status_periods USING btree (market_id, seller_id) WHERE ((ended_at IS NULL) AND (kind = 'closed'::text))",
  // The closings since a date (`breaksSince`).
  'sellers.store_status_periods_market_id_seller_id_last_date_closed_idx':
    "CREATE INDEX store_status_periods_market_id_seller_id_last_date_closed_idx ON sellers.store_status_periods USING btree (market_id, seller_id, last_date) WHERE (kind = 'closed'::text)",
  'sellers.store_status_periods_market_id_seller_id_short_key':
    "CREATE UNIQUE INDEX store_status_periods_market_id_seller_id_short_key ON sellers.store_status_periods USING btree (market_id, seller_id) WHERE ((ended_at IS NULL) AND (kind <> 'closed'::text))",
  'sellers.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON sellers.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Tax section PR 0.5: the index behind the no-overlap rule, which leaves corrected periods out, and
  // the purge of evidence files that no change took.
  'sellers.tax_registration_periods_no_overlap_excl':
    "CREATE INDEX tax_registration_periods_no_overlap_excl ON sellers.tax_registration_periods USING gist (market_id, seller_id, tstzrange(valid_from, valid_to, '[)'::text)) WHERE (replaced_at IS NULL)",
  'sellers.tax_evidence_files_market_id_uploaded_at_unused_idx':
    'CREATE INDEX tax_evidence_files_market_id_uploaded_at_unused_idx ON sellers.tax_evidence_files USING btree (market_id, uploaded_at) WHERE (change_id IS NULL)',
  'sellers.seller_business_activities_one_main_key':
    'CREATE UNIQUE INDEX seller_business_activities_one_main_key ON sellers.seller_business_activities USING btree (market_id, seller_id) WHERE is_main',
  // Business activities v2 phase 3: at most one open change request per seller.
  'sellers.seller_activity_change_requests_one_open_key':
    "CREATE UNIQUE INDEX seller_activity_change_requests_one_open_key ON sellers.seller_activity_change_requests USING btree (market_id, seller_id) WHERE (status = 'open'::text)",
  // Multi-culture package 1: at most one default culture per Market.
  'catalog.cultures_one_default_key':
    'CREATE UNIQUE INDEX cultures_one_default_key ON catalog.cultures USING btree (market_id) WHERE is_default',
  // Customers phase 3: the relay's claim index of engagement.outbox.
  'engagement.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON engagement.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Customers (package 5a): the relay's claim index of customers.outbox.
  'customers.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON customers.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Shipping (SHP-02/03): the relay's claim index of shipping.outbox.
  'shipping.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON shipping.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Storefront (SEO settings S1): the relay's claim index of storefront.outbox.
  'storefront.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON storefront.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Lawyer's answer 8: one open case per seller without a payout account.
  'sellers.payout_account_cases_market_id_seller_id_open_key':
    'CREATE UNIQUE INDEX payout_account_cases_market_id_seller_id_open_key ON sellers.payout_account_cases USING btree (market_id, seller_id) WHERE (closed_at IS NULL)',
  // Lawyer's answer 10: one open request per seller to accept new Seller terms.
  'sellers.terms_requests_market_id_seller_id_open_key':
    'CREATE UNIQUE INDEX terms_requests_market_id_seller_id_open_key ON sellers.terms_requests USING btree (market_id, seller_id) WHERE ((accepted_at IS NULL) AND (closed_at IS NULL))',
  // Tax section PR 4.1: one open report per seller.
  'sellers.tax_reports_one_open_key':
    "CREATE UNIQUE INDEX tax_reports_one_open_key ON sellers.tax_reports USING btree (market_id, seller_id) WHERE (status = 'open'::text)",
  // Net revenue PR 1.2: the relay's claim indexes of promotions.outbox and wallet.outbox.
  'marketing.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON marketing.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Marketing PR 3.5: one live invite code per shop, and the referrals the hourly check walks.
  // Marketing PR 6.1: the points the settling job looks at again, by time.
  'loyalty.order_points_waiting_idx':
    "CREATE INDEX order_points_waiting_idx ON loyalty.order_points USING btree (market_id, check_at, seller_order_id) WHERE (state = 'WAITING'::text)",
  // Marketing PR 6.3: the relay's claim index, the redemptions tried again by time, one reward each.
  'loyalty.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON loyalty.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'loyalty.redemptions_held_idx':
    "CREATE INDEX redemptions_held_idx ON loyalty.redemptions USING btree (market_id, check_at, id) WHERE (state = 'HELD'::text)",
  'loyalty.redemptions_made_key':
    'CREATE UNIQUE INDEX redemptions_made_key ON loyalty.redemptions USING btree (market_id, kind, made_id) WHERE (made_id IS NOT NULL)',
  // The extra points a shop pays for (marketing PR 6.8): one charge per order, and those not posted yet.
  'loyalty.shop_charges_charge_key':
    "CREATE UNIQUE INDEX shop_charges_charge_key ON loyalty.shop_charges USING btree (market_id, seller_order_id) WHERE (kind = 'CHARGE'::text)",
  'loyalty.shop_charges_open_idx':
    'CREATE INDEX shop_charges_open_idx ON loyalty.shop_charges USING btree (market_id, id) WHERE (posted_at IS NULL)',
  // Marketing PR 6.7: the accounts whose points end soon.
  'loyalty.accounts_ending_idx':
    'CREATE INDEX accounts_ending_idx ON loyalty.accounts USING btree (market_id, account_id) WHERE ((ends_at IS NOT NULL) AND (closed_at IS NULL))',
  // Marketing PR 6.5: an activity gives its points once for what it was for.
  'loyalty.activity_awards_live_key':
    "CREATE UNIQUE INDEX activity_awards_live_key ON loyalty.activity_awards USING btree (market_id, account_id, kind, subject) WHERE (state <> 'ENDED'::text)",
  'marketing.seller_referral_links_one_live_per_seller_key':
    'CREATE UNIQUE INDEX seller_referral_links_one_live_per_seller_key ON marketing.seller_referral_links USING btree (market_id, seller_id) WHERE (revoked_at IS NULL)',
  'marketing.seller_referrals_open_idx':
    "CREATE INDEX seller_referrals_open_idx ON marketing.seller_referrals USING btree (market_id, id) WHERE ((status = ANY (ARRAY['JOINED'::text, 'RUNNING'::text, 'HELD'::text])) OR ((status = 'REACHED'::text) AND (reward_state = 'NONE'::text)) OR ((status = 'REJECTED'::text) AND (reward_state = ANY (ARRAY['NONE'::text, 'CANCELLING'::text]))))",
  'promotions.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON promotions.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  'wallet.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON wallet.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // Email texts PR 0.2 (ADR-0075): the relay's claim index of notifications.outbox.
  'notifications.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON notifications.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // AI Gateway G6e2: the relay's claim index of settings.outbox (the in-house rollback notice).
  'settings.outbox_market_id_event_id_unpublished_idx':
    'CREATE INDEX outbox_market_id_event_id_unpublished_idx ON settings.outbox USING btree (market_id, event_id) WHERE (published_at IS NULL)',
  // ADR-0076: the live versions of a rule are one chain, and no two start together.
  'settings.law_rule_versions_live_follows_key':
    'CREATE UNIQUE INDEX law_rule_versions_live_follows_key ON settings.law_rule_versions USING btree (market_id, rule, follows_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
  'settings.law_rule_versions_live_starts_at_key':
    'CREATE UNIQUE INDEX law_rule_versions_live_starts_at_key ON settings.law_rule_versions USING btree (market_id, rule, starts_at) WHERE (cancelled_at IS NULL)',
  // ADR-0076: one open proposal per Market and rule.
  'settings.law_rule_proposals_open_key':
    "CREATE UNIQUE INDEX law_rule_proposals_open_key ON settings.law_rule_proposals USING btree (market_id, rule) WHERE ((state)::text = 'open'::text)",
  // Tax section PR 1.1: one open proposal per Market and protected tax setting.
  'settings.tax_setting_proposals_open_key':
    "CREATE UNIQUE INDEX tax_setting_proposals_open_key ON settings.tax_setting_proposals USING btree (market_id, code) WHERE ((state)::text = 'open'::text)",
  // Reviews v2 phase 0 PR 1b: one live row of a blocked word per Market, language and word.
  'settings.blocked_words_live_key':
    'CREATE UNIQUE INDEX blocked_words_live_key ON settings.blocked_words USING btree (market_id, language, word) WHERE (removed_at IS NULL)',
  // Unified blocked words phase 2: one starter category of a code per Market.
  'settings.blocked_word_categories_code_key':
    'CREATE UNIQUE INDEX blocked_word_categories_code_key ON settings.blocked_word_categories USING btree (market_id, code) WHERE (code IS NOT NULL)',
  // Shipping (package 5e): the status poll's order, never-asked first, over the open bookings.
  // Rebook (Fulfilment phase 6): one live booking per seller order; the closed ones stay as history.
  'shipping.carrier_bookings_live_seller_order_key':
    'CREATE UNIQUE INDEX carrier_bookings_live_seller_order_key ON shipping.carrier_bookings USING btree (market_id, seller_order_id) WHERE (superseded_at IS NULL)',
  'shipping.carrier_bookings_market_id_fleet_polled_at_open_idx':
    "CREATE INDEX carrier_bookings_market_id_fleet_polled_at_open_idx ON shipping.carrier_bookings USING btree (market_id, fleet, polled_at NULLS FIRST, created_at) WHERE (progress = ANY (ARRAY['booked'::text, 'picked-up'::text]))",
  // Courier invoices (delivery cost report, phase 3): a delivery's charge of one kind counts once
  // across every invoice, and a fleet's invoice number is taken once until that invoice is voided.
  'shipping.courier_invoice_lines_counted_once_key':
    "CREATE UNIQUE INDEX courier_invoice_lines_counted_once_key ON shipping.courier_invoice_lines USING btree (market_id, booking_id, kind) WHERE (counts AND (kind <> ALL (ARRAY['adjustment'::text, 'other'::text])))",
  'shipping.courier_invoices_number_live_key':
    "CREATE UNIQUE INDEX courier_invoices_number_live_key ON shipping.courier_invoices USING btree (market_id, fleet, lower((number)::text)) WHERE (status <> 'voided'::text)",
  'sellers.seller_files_market_id_identifier_index_idx':
    'CREATE INDEX seller_files_market_id_identifier_index_idx ON sellers.seller_files USING btree (market_id, identifier_index) WHERE (identifier_index IS NOT NULL)',
  // ADR-0060 phase 4 (docs/design/data/sellers.md, sellers follow their postcode): sellers by
  // postcode for an area change, and the fill job's page of files still without one.
  'sellers.seller_files_market_id_operating_postcode_idx':
    'CREATE INDEX seller_files_market_id_operating_postcode_idx ON sellers.seller_files USING btree (market_id, operating_postcode) WHERE (operating_postcode IS NOT NULL)',
  'sellers.seller_files_market_id_seller_id_unfilled_idx':
    'CREATE INDEX seller_files_market_id_seller_id_unfilled_idx ON sellers.seller_files USING btree (market_id, seller_id) WHERE ((operating_postcode IS NULL) AND (address_ciphertext IS NOT NULL))',
  // docs/design/data/sellers.md 7 (A4) and 9.1 migration 7 (slice 6): the "Incomplete" tab and the
  // purge read the files that were never approved by (last_changed_at, seller_id).
  'sellers.seller_files_market_id_last_changed_at_seller_id_unapproved_idx':
    'CREATE INDEX seller_files_market_id_last_changed_at_seller_id_unapproved_idx ON sellers.seller_files USING btree (market_id, last_changed_at, seller_id) WHERE (approved_revision_id IS NULL)',
  // docs/design/data/sellers.md 10.2 (seller sign-up PR 0.6b): purged sellers whose access identity
  // has not erased yet.
  'sellers.purged_applications_market_id_purged_at_open_idx':
    'CREATE INDEX purged_applications_market_id_purged_at_open_idx ON sellers.purged_applications USING btree (market_id, purged_at) WHERE (access_erased_at IS NULL)',
  // docs/design/data/sellers.md A11, 3.13 (slice 7a-decide): the decisions in flight for the
  // reconciliation job, one open flag per seller and code, and the open flags for the admin list.
  'sellers.seller_files_market_id_decision_intent_since_idx':
    'CREATE INDEX seller_files_market_id_decision_intent_since_idx ON sellers.seller_files USING btree (market_id, decision_intent_since) WHERE (decision_intent IS NOT NULL)',
  // ADR-0071 decision 1.8: the few files with an open changes request (tab and count).
  'sellers.seller_files_market_id_seller_id_changes_idx':
    'CREATE INDEX seller_files_market_id_seller_id_changes_idx ON sellers.seller_files USING btree (market_id, seller_id) WHERE (changes_revision_id IS NOT NULL)',
  'sellers.admin_flags_market_id_seller_id_code_open_key':
    'CREATE UNIQUE INDEX admin_flags_market_id_seller_id_code_open_key ON sellers.admin_flags USING btree (market_id, seller_id, code) WHERE (cleared_at IS NULL)',
  'reviews.review_photos_deleting_idx':
    "CREATE INDEX review_photos_deleting_idx ON reviews.review_photos USING btree (market_id, deleting_at) WHERE (status = 'deleting'::text)",
  'reviews.review_replies_market_id_review_id_published_key':
    "CREATE UNIQUE INDEX review_replies_market_id_review_id_published_key ON reviews.review_replies USING btree (market_id, review_id) WHERE (status = 'published'::text)",
  'sellers.admin_flags_market_id_raised_at_open_idx':
    'CREATE INDEX admin_flags_market_id_raised_at_open_idx ON sellers.admin_flags USING btree (market_id, raised_at, id) WHERE (cleared_at IS NULL)',
  'sellers.shop_slugs_market_id_seller_id_held_key':
    "CREATE UNIQUE INDEX shop_slugs_market_id_seller_id_held_key ON sellers.shop_slugs USING btree (market_id, seller_id) WHERE (state = 'held'::text)",
  // The admin Activity list by seller (platform.md 11.7).
  'platform.audit_log_market_id_after_seller_id_occurred_at_id_idx':
    "CREATE INDEX audit_log_market_id_after_seller_id_occurred_at_id_idx ON platform.audit_log USING btree (market_id, ((after ->> 'sellerId'::text)), occurred_at, id) WHERE ((after ->> 'sellerId'::text) IS NOT NULL)",
  'platform.audit_log_market_id_before_seller_id_occurred_at_id_idx':
    "CREATE INDEX audit_log_market_id_before_seller_id_occurred_at_id_idx ON platform.audit_log USING btree (market_id, ((before ->> 'sellerId'::text)), occurred_at, id) WHERE ((before ->> 'sellerId'::text) IS NOT NULL)",
  'platform.event_delivery_market_id_next_attempt_at_pending_idx':
    "CREATE INDEX event_delivery_market_id_next_attempt_at_pending_idx ON platform.event_delivery USING btree (market_id, next_attempt_at) WHERE (status = 'pending'::text)",
  // ServiceArea store (ADR-0060): no postcode in two areas of a Market, exact and interval entries.
  'platform.service_area_postcodes_exact_key':
    'CREATE UNIQUE INDEX service_area_postcodes_exact_key ON platform.service_area_postcodes USING btree (market_id, tenant_id, exact) WHERE (exact IS NOT NULL)',
  'platform.service_area_postcodes_no_overlap_excl':
    "CREATE INDEX service_area_postcodes_no_overlap_excl ON platform.service_area_postcodes USING gist (market_id, tenant_id, length, int8range(low, high, '[]'::text)) WHERE (exact IS NULL)",
  // Connections (ADR-0080): the hourly clean-up, the sets of one service that still hold a value, and
  // one row in the whole database for a service every Market shares.
  'platform.service_connection_values_market_id_expires_at_idx':
    'CREATE INDEX service_connection_values_market_id_expires_at_idx ON platform.service_connection_values USING btree (market_id, expires_at) WHERE ((erased_at IS NULL) AND (expires_at IS NOT NULL))',
  'platform.service_connection_values_market_id_service_idx':
    'CREATE INDEX service_connection_values_market_id_service_idx ON platform.service_connection_values USING btree (market_id, service) WHERE (erased_at IS NULL)',
  'platform.service_connections_service_site_key':
    "CREATE UNIQUE INDEX service_connections_service_site_key ON platform.service_connections USING btree (service) WHERE ((scope)::text = 'site'::text)",
  // Storefront: at most one draft and one published version per page.
  'storefront.page_versions_one_draft_key':
    "CREATE UNIQUE INDEX page_versions_one_draft_key ON storefront.page_versions USING btree (market_id, page_id) WHERE (state = 'draft'::text)",
  'storefront.page_versions_one_published_key':
    "CREATE UNIQUE INDEX page_versions_one_published_key ON storefront.page_versions USING btree (market_id, page_id) WHERE (state = 'published'::text)",
  // Page editor PR 4.1: one active schedule per page, and the worker's two due scans.
  'storefront.page_schedules_one_active_key':
    "CREATE UNIQUE INDEX page_schedules_one_active_key ON storefront.page_schedules USING btree (market_id, page_id) WHERE (state = ANY (ARRAY['scheduled'::text, 'live'::text]))",
  'storefront.page_schedules_due_publish_idx':
    "CREATE INDEX page_schedules_due_publish_idx ON storefront.page_schedules USING btree (market_id, publish_at) WHERE (state = 'scheduled'::text)",
  'storefront.page_schedules_due_return_idx':
    "CREATE INDEX page_schedules_due_return_idx ON storefront.page_schedules USING btree (market_id, revert_at) WHERE (state = 'live'::text)",
  // Storefront Showcases (design v5): the buyer read and the end sweep look only at live ones.
  'storefront.showcases_live_idx':
    "CREATE INDEX showcases_live_idx ON storefront.showcases USING btree (market_id, ends_at) WHERE (state = 'live'::text)",
  // Storefront CMS › Footer: what buyers see and the history read the newest published versions.
  'storefront.footer_versions_published_idx':
    "CREATE INDEX footer_versions_published_idx ON storefront.footer_versions USING btree (market_id, version DESC) WHERE ((kind)::text = 'published'::text)",
  // Storefront CMS › Menus: what an admin published last and the history of each site menu.
  'storefront.site_menu_versions_published_idx':
    "CREATE INDEX site_menu_versions_published_idx ON storefront.site_menu_versions USING btree (market_id, menu, version DESC) WHERE ((kind)::text = 'published'::text)",
  // Storefront CMS › Mega menus: one of 30 places per menu that is not archived, and the history.
  'storefront.mega_menus_active_slot_key':
    'CREATE UNIQUE INDEX mega_menus_active_slot_key ON storefront.mega_menus USING btree (market_id, slot) WHERE (archived_at IS NULL)',
  'storefront.mega_menu_versions_published_idx':
    "CREATE INDEX mega_menu_versions_published_idx ON storefront.mega_menu_versions USING btree (market_id, menu_id, version DESC) WHERE ((kind)::text = 'published'::text)",
  // Storefront CMS › Sliders: one of 100 places per slider that is not archived, and the history.
  'storefront.sliders_active_slot_key':
    'CREATE UNIQUE INDEX sliders_active_slot_key ON storefront.sliders USING btree (market_id, slot) WHERE (archived_at IS NULL)',
  'storefront.slider_versions_published_idx':
    "CREATE INDEX slider_versions_published_idx ON storefront.slider_versions USING btree (market_id, slider_id, version DESC) WHERE ((kind)::text = 'published'::text)",
  // One prepared and one recorded answer of the tax adviser per topic (ADR-0073 decision 4).
  'tax.adviser_answers_market_id_topic_draft_key':
    "CREATE UNIQUE INDEX adviser_answers_market_id_topic_draft_key ON tax.adviser_answers USING btree (market_id, topic) WHERE (status = 'draft'::text)",
  'tax.adviser_answers_market_id_topic_recorded_key':
    "CREATE UNIQUE INDEX adviser_answers_market_id_topic_recorded_key ON tax.adviser_answers USING btree (market_id, topic) WHERE (status = 'recorded'::text)",
  // One prepared period of Mondapac's own registration, and one recorded per start (ADR-0073 decision 6).
  'tax.own_registrations_market_id_draft_key':
    "CREATE UNIQUE INDEX own_registrations_market_id_draft_key ON tax.own_registrations USING btree (market_id) WHERE (status = 'draft'::text)",
  'tax.own_registrations_market_id_starts_at_recorded_key':
    "CREATE UNIQUE INDEX own_registrations_market_id_starts_at_recorded_key ON tax.own_registrations USING btree (market_id, starts_at) WHERE (status = 'recorded'::text)",
  // One uncancelled version per start of a Market; the read at checkout uses it too (ADR-0073).
  'tax.tax_strategies_market_id_starts_at_scheduled_key':
    "CREATE UNIQUE INDEX tax_strategies_market_id_starts_at_scheduled_key ON tax.tax_strategies USING btree (market_id, starts_at) NULLS NOT DISTINCT WHERE (status = 'scheduled'::text)",
  // Tax: at most one active strategy per Market.
  'tax.tax_strategies_one_active_key':
    'CREATE UNIQUE INDEX tax_strategies_one_active_key ON tax.tax_strategies USING btree (market_id) WHERE active',
  // Customer wallet (package 1): the expiry sweeps, the held holds of one wallet for the books
  // check, and the journals of one hold or one lot for the commit-time checks.
  // Admin credit (package 2a): the pending requests, for the expiry sweep.
  'wallet.admin_credit_requests_market_id_expires_at_id_idx':
    "CREATE INDEX admin_credit_requests_market_id_expires_at_id_idx ON wallet.admin_credit_requests USING btree (market_id, expires_at, id) WHERE (status = 'pending'::text)",
  'wallet.credit_settlement_requests_market_id_credit_request_id_idx':
    'CREATE INDEX credit_settlement_requests_market_id_credit_request_id_idx ON wallet.credit_settlement_requests USING btree (market_id, credit_request_id) WHERE (credit_request_id IS NOT NULL)',
  'wallet.credit_settlement_requests_market_id_grant_journal_id_idx':
    'CREATE INDEX credit_settlement_requests_market_id_grant_journal_id_idx ON wallet.credit_settlement_requests USING btree (market_id, grant_journal_id) WHERE (grant_journal_id IS NOT NULL)',
  'wallet.credit_settlement_requests_market_id_expires_at_id_idx':
    "CREATE INDEX credit_settlement_requests_market_id_expires_at_id_idx ON wallet.credit_settlement_requests USING btree (market_id, expires_at, id) WHERE (status = 'pending'::text)",
  'wallet.credit_settlement_requests_one_pending_key':
    "CREATE UNIQUE INDEX credit_settlement_requests_one_pending_key ON wallet.credit_settlement_requests USING btree (market_id, wallet_account_id) WHERE (status = 'pending'::text)",
  'wallet.credit_settlement_requests_payment_key':
    "CREATE UNIQUE INDEX credit_settlement_requests_payment_key ON wallet.credit_settlement_requests USING btree (market_id, payment_reference_key) WHERE (status = ANY (ARRAY['settled'::text, 'pending'::text, 'approved'::text]))",
  'wallet.holds_market_id_expires_at_id_idx':
    "CREATE INDEX holds_market_id_expires_at_id_idx ON wallet.holds USING btree (market_id, expires_at, id) WHERE (status = 'held'::text)",
  'wallet.holds_market_id_wallet_account_id_amount_minor_idx':
    "CREATE INDEX holds_market_id_wallet_account_id_amount_minor_idx ON wallet.holds USING btree (market_id, wallet_account_id, amount_minor) WHERE (status = 'held'::text)",
  'wallet.journals_market_id_hold_id_idx':
    'CREATE INDEX journals_market_id_hold_id_idx ON wallet.journals USING btree (market_id, hold_id) WHERE (hold_id IS NOT NULL)',
  'wallet.journals_market_id_lot_id_idx':
    'CREATE INDEX journals_market_id_lot_id_idx ON wallet.journals USING btree (market_id, lot_id) WHERE (lot_id IS NOT NULL)',
  'wallet.limit_versions_chain_key':
    'CREATE UNIQUE INDEX limit_versions_chain_key ON wallet.limit_versions USING btree (market_id, setting, supersedes_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
  // The journals of one settlement, for its commit-time check.
  'wallet.journals_market_id_settlement_id_idx':
    'CREATE INDEX journals_market_id_settlement_id_idx ON wallet.journals USING btree (market_id, settlement_id) WHERE (settlement_id IS NOT NULL)',
  'wallet.lots_market_id_expires_at_id_idx':
    "CREATE INDEX lots_market_id_expires_at_id_idx ON wallet.lots USING btree (market_id, expires_at, id) WHERE ((source = 'promo'::text) AND (remaining_minor > 0))",
  // Reviews: public list pages read published reviews only (newest first, optionally by rating).
  'reviews.product_reviews_public_list_helpful_idx':
    "CREATE INDEX product_reviews_public_list_helpful_idx ON reviews.product_reviews USING btree (market_id, product_id, helpful_count DESC, published_at DESC, id DESC) WHERE (status = 'published'::text)",
  'reviews.product_reviews_public_list_idx':
    "CREATE INDEX product_reviews_public_list_idx ON reviews.product_reviews USING btree (market_id, product_id, published_at DESC, id DESC) WHERE (status = 'published'::text)",
  'reviews.product_reviews_public_list_rating_idx':
    "CREATE INDEX product_reviews_public_list_rating_idx ON reviews.product_reviews USING btree (market_id, product_id, rating, published_at DESC, id DESC) WHERE (status = 'published'::text)",
  // Reporting: the deliveries with a result (the biggest losses first), and the few whose cost is
  // still open, which the nightly reconcile reads again (delivery cost report, PR 1.3).
  'reporting.delivery_costs_market_id_result_amount_seller_order_id_idx':
    'CREATE INDEX delivery_costs_market_id_result_amount_seller_order_id_idx ON reporting.delivery_costs USING btree (market_id, result_amount, seller_order_id) WHERE (result_amount IS NOT NULL)',
  'reporting.delivery_costs_market_id_seller_order_id_unsettled_idx':
    "CREATE INDEX delivery_costs_market_id_seller_order_id_unsettled_idx ON reporting.delivery_costs USING btree (market_id, seller_order_id) WHERE ((cost_status)::text = ANY ((ARRAY['unknown'::character varying, 'waiting'::character varying])::text[]))",
  // Reporting: one request for a month end package waits at a time (accounting 3.2).
  'reporting.month_end_packages_waiting_key':
    "CREATE UNIQUE INDEX month_end_packages_waiting_key ON reporting.month_end_packages USING btree (market_id, month) WHERE ((state)::text = 'waiting'::text)",
  // Reporting: the orders whose net revenue a later read can still settle (net revenue, PR 2.1).
  'reporting.order_net_revenue_market_id_order_id_unsettled_idx':
    "CREATE INDEX order_net_revenue_market_id_order_id_unsettled_idx ON reporting.order_net_revenue USING btree (market_id, order_id) WHERE ((status)::text = ANY ((ARRAY['waiting'::character varying, 'disputed'::character varying, 'unknown'::character varying])::text[]))",
  // Hidden for a check of a shop's dispute (the lawyer's answer 15): the reviews whose check is due.
  'reviews.product_reviews_check_due_idx':
    'CREATE INDEX product_reviews_check_due_idx ON reviews.product_reviews USING btree (market_id, check_due_at) WHERE (check_due_at IS NOT NULL)',
  // The admin dashboard's review counts (dashboards v2, phase 2) read the Market's published reviews by time.
  'reviews.product_reviews_market_published_idx':
    "CREATE INDEX product_reviews_market_published_idx ON reviews.product_reviews USING btree (market_id, published_at) WHERE (status = 'published'::text)",
  // The shop's Reviews list (super list 32) reads its published reviews by Market and seller.
  'reviews.product_reviews_seller_published_idx':
    "CREATE INDEX product_reviews_seller_published_idx ON reviews.product_reviews USING btree (market_id, seller_id, published_at DESC, id DESC) WHERE (status = 'published'::text)",
  // Promotions: the real and the RECORDED credits each have a partial unique key over kind and
  // source, and over the idempotency key (the plain lookup index by source is not partial).
  'promotions.credit_issuances_real_idempotency_key':
    "CREATE UNIQUE INDEX credit_issuances_real_idempotency_key ON promotions.credit_issuances USING btree (market_id, idempotency_key) WHERE (status <> 'RECORDED'::text)",
  'promotions.credit_issuances_real_source_key':
    "CREATE UNIQUE INDEX credit_issuances_real_source_key ON promotions.credit_issuances USING btree (market_id, kind, source_id) WHERE (status <> 'RECORDED'::text)",
  'promotions.credit_issuances_recorded_idempotency_key':
    "CREATE UNIQUE INDEX credit_issuances_recorded_idempotency_key ON promotions.credit_issuances USING btree (market_id, idempotency_key) WHERE (status = 'RECORDED'::text)",
  'promotions.credit_issuances_recorded_source_key':
    "CREATE UNIQUE INDEX credit_issuances_recorded_source_key ON promotions.credit_issuances USING btree (market_id, kind, source_id) WHERE (status = 'RECORDED'::text)",
  // Promotions: a promotion has at most one open review entry (a unique key over open rows only).
  'promotions.promotion_reviews_one_open_idx':
    "CREATE UNIQUE INDEX promotion_reviews_one_open_idx ON promotions.promotion_reviews USING btree (market_id, promotion_id) WHERE (status = 'OPEN'::text)",
  // Promotions: one open request for a second admin per promotion.
  'promotions.promotion_approvals_pending_key':
    "CREATE UNIQUE INDEX promotion_approvals_pending_key ON promotions.promotion_approvals USING btree (market_id, promotion_id) WHERE (status = 'PENDING'::text)",
  // Promotions: the gift coupons that wait for a second admin, longest wait first.
  'promotions.promotion_gift_coupons_pending_idx':
    "CREATE INDEX promotion_gift_coupons_pending_idx ON promotions.promotion_gift_coupons USING btree (market_id, requested_at, id) WHERE (status = 'PENDING'::text)",
  // Promotions: the apology coupons that wait for a second admin, longest wait first.
  'promotions.promotion_apologies_pending_idx':
    "CREATE INDEX promotion_apologies_pending_idx ON promotions.promotion_apologies USING btree (market_id, requested_at, id) WHERE (status = 'PENDING'::text)",
  // Promotions: the uses of one generated code that an account holds (its limit per account).
  'promotions.promotion_code_uses_account_live_idx':
    "CREATE INDEX promotion_code_uses_account_live_idx ON promotions.promotion_code_uses USING btree (market_id, code_hash, customer_account_id) WHERE (status <> 'RELEASED'::text)",
  // Promotions: the coupons of customers that end soon.
  'promotions.promotion_coupon_grants_open_ends_at_idx':
    'CREATE INDEX promotion_coupon_grants_open_ends_at_idx ON promotions.promotion_coupon_grants USING btree (market_id, ends_at) WHERE ((cancelled_at IS NULL) AND (NOT test_mode) AND (ends_at IS NOT NULL))',
  // Promotions: a single-use code added to an account is that account's alone.
  'promotions.promotion_saved_codes_exclusive_key':
    'CREATE UNIQUE INDEX promotion_saved_codes_exclusive_key ON promotions.promotion_saved_codes USING btree (market_id, code_hash) WHERE exclusive',
  // Promotions T2: the redemption counts read over the rows that hold, the open reservations of the
  // sweep, and the backstop of one live first-order discount per customer.
  'promotions.redemptions_confirmed_idx':
    'CREATE INDEX redemptions_confirmed_idx ON promotions.redemptions USING btree (market_id, confirmed_at) WHERE (confirmed_at IS NOT NULL)',
  'promotions.redemptions_customer_live_idx':
    "CREATE INDEX redemptions_customer_live_idx ON promotions.redemptions USING btree (market_id, promotion_id, customer_account_id) WHERE (status <> 'RELEASED'::text)",
  'promotions.redemptions_first_order_month_idx':
    "CREATE INDEX redemptions_first_order_month_idx ON promotions.redemptions USING btree (market_id, budget_month, amount_minor) WHERE ((kind = 'FIRST_ORDER'::text) AND (status <> 'RELEASED'::text))",
  'promotions.redemptions_first_order_once_idx':
    "CREATE UNIQUE INDEX redemptions_first_order_once_idx ON promotions.redemptions USING btree (market_id, customer_account_id) WHERE ((kind = 'FIRST_ORDER'::text) AND (status <> 'RELEASED'::text))",
  // Marketing plan PR 0.8: the paid orders cancelled in a window, for reporting's sync.
  'promotions.redemptions_released_idx':
    'CREATE INDEX redemptions_released_idx ON promotions.redemptions USING btree (market_id, released_at) WHERE ((released_at IS NOT NULL) AND (confirmed_at IS NOT NULL))',
  'promotions.redemptions_reserved_idx':
    "CREATE INDEX redemptions_reserved_idx ON promotions.redemptions USING btree (market_id, reserved_at, id) WHERE (status = 'RESERVED'::text)",
  'promotions.redemptions_units_live_idx':
    "CREATE INDEX redemptions_units_live_idx ON promotions.redemptions USING btree (market_id, promotion_id, units) WHERE ((status <> 'RELEASED'::text) AND (units IS NOT NULL))",
  // FE-20261225-referral-reward-after-refund-window: the referrals whose return period is over.
  'promotions.referrals_due_idx':
    "CREATE INDEX referrals_due_idx ON promotions.referrals USING btree (market_id, due_at, id) WHERE (status = 'WAITING'::text)",
  'promotions.referrals_held_idx':
    "CREATE INDEX referrals_held_idx ON promotions.referrals USING btree (market_id, held_at, id) WHERE (status = 'HELD'::text)",
  // The changes of a dated limit that are not cancelled are one chain.
  'loyalty.limit_versions_chain_key':
    'CREATE UNIQUE INDEX limit_versions_chain_key ON loyalty.limit_versions USING btree (market_id, setting, supersedes_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
  'promotions.limit_versions_chain_key':
    'CREATE UNIQUE INDEX limit_versions_chain_key ON promotions.limit_versions USING btree (market_id, setting, supersedes_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
  // The changes of a dated limit that are not cancelled are one chain (delivery and order limits).
  'sellers.limit_versions_chain_key':
    'CREATE UNIQUE INDEX limit_versions_chain_key ON sellers.limit_versions USING btree (market_id, setting, supersedes_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
  // The changes of a dated limit that are not cancelled are one chain (delivery and order limits).
  'shipping.limit_versions_chain_key':
    'CREATE UNIQUE INDEX limit_versions_chain_key ON shipping.limit_versions USING btree (market_id, setting, supersedes_id) NULLS NOT DISTINCT WHERE (cancelled_at IS NULL)',
};

const OUTBOX_COLUMNS = `
SELECT n.nspname AS schema,
       string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod) ||
                  CASE WHEN a.attnotnull THEN ' not null' ELSE '' END ||
                  CASE WHEN a.atthasdef THEN ' default' ELSE '' END,
                  ', ' ORDER BY a.attnum) AS columns
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
 WHERE c.relkind = 'r' AND c.relname = 'outbox'
 GROUP BY n.nspname
 ORDER BY 1`;

const PARTIAL_INDEX_DEFINITIONS = `
SELECT n.nspname || '.' || ic.relname AS name, pg_get_indexdef(i.indexrelid) AS definition
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_namespace n ON n.oid = ic.relnamespace
 WHERE i.indpred IS NOT NULL
   AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
 ORDER BY 1`;

describe('outbox tables and partial indexes (database catalog)', () => {
  let sql: Client;

  beforeAll(async () => {
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });

  afterAll(async () => {
    await sql.end();
  });

  it('has an outbox table for every module outbox of the model map, and no other', async () => {
    const { rows } = await sql.query<{ schema: string }>(OUTBOX_COLUMNS);
    const expected = Object.values(modelMap.modules)
      .filter((module) => module.outboxModel !== null)
      .map((module) => modelMap.models[module.outboxModel!]!.schema)
      .sort();

    expect(rows.map((row) => row.schema)).toEqual(expected);
    expect(expected).toContain('identity');
  });

  it('gives every outbox table the same columns: the envelope, published_at, no default', async () => {
    const { rows } = await sql.query<{ schema: string; columns: string }>(OUTBOX_COLUMNS);

    for (const row of rows) {
      expect({ [row.schema]: row.columns }).toEqual({
        [row.schema]:
          'event_id uuid not null, type text not null, ' +
          'occurred_at timestamp(6) with time zone not null, ' +
          'market_id character varying(8) not null, tenant_id text not null, ' +
          'aggregate_type text not null, aggregate_id uuid not null, ' +
          'aggregate_version integer not null, correlation_id text not null, ' +
          'causation_id uuid, payload jsonb not null, ' +
          'published_at timestamp(6) with time zone',
      });
    }
  });

  it('has exactly the checked-in partial indexes', async () => {
    const { rows } = await sql.query<{ name: string; definition: string }>(
      PARTIAL_INDEX_DEFINITIONS,
    );

    expect(Object.fromEntries(rows.map((row) => [row.name, row.definition]))).toEqual(
      PARTIAL_INDEXES,
    );
  });

  it('has exactly the checked-in exclusion constraints (Prisma does not model them)', async () => {
    const { rows } = await sql.query<{ name: string; definition: string }>(
      `SELECT n.nspname || '.' || c.conname AS name, pg_get_constraintdef(c.oid) AS definition
         FROM pg_constraint c
         JOIN pg_namespace n ON n.oid = c.connamespace
        WHERE c.contype = 'x' AND n.nspname NOT IN ('pg_catalog', 'information_schema')
          AND n.nspname NOT LIKE 'pg\\_%'
        ORDER BY 1`,
    );

    // docs/design/data/sellers.md 3.7 and 9.5: no two periods of one seller overlap,
    // corrected ones aside.
    // docs/design/data/pricing.md 3.3 (PD1): no two effective regular periods of a series overlap.
    // The same for the effective periods of special prices (PD2).
    // ADR-0060 decision 5: no postcode in two ServiceAreas of a Market (the length keeps "0800"
    // apart from "800").
    expect(Object.fromEntries(rows.map((row) => [row.name, row.definition]))).toEqual({
      'commission_payouts.commission_rewards_rate_period_excl':
        "EXCLUDE USING gist (market_id WITH =, seller_id WITH =, tstzrange(starts_at, ends_at, '[)'::text) WITH &&) WHERE (((kind = 'RATE'::text) AND (cancelled_at IS NULL)))",
      'platform.service_area_postcodes_no_overlap_excl':
        "EXCLUDE USING gist (market_id WITH =, tenant_id WITH =, length WITH =, int8range(low, high, '[]'::text) WITH &&) WHERE ((exact IS NULL))",
      'pricing.regular_price_records_effective_period_excl':
        "EXCLUDE USING gist (market_id WITH =, series_id WITH =, tstzrange(effective_from, effective_to, '[)'::text) WITH &&) WHERE ((status = ANY (ARRAY['accepted'::text, 'approved'::text])))",
      'pricing.special_price_records_effective_period_excl':
        "EXCLUDE USING gist (market_id WITH =, series_id WITH =, tstzrange(effective_from, GREATEST(effective_from, LEAST(ends_at, COALESCE(withdrawn_at, 'infinity'::timestamp with time zone))), '[)'::text) WITH &&) WHERE ((status = ANY (ARRAY['accepted'::text, 'approved'::text, 'withdrawn'::text])))",
      'sellers.tax_registration_periods_no_overlap_excl':
        "EXCLUDE USING gist (market_id WITH =, seller_id WITH =, tstzrange(valid_from, valid_to, '[)'::text) WITH &&) WHERE ((replaced_at IS NULL))",
    });
  });
});
