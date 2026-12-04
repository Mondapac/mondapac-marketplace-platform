-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."popups" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "internal_name" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "priority" INTEGER NOT NULL,
    "live_version_id" UUID,
    "draft_version_id" UUID,
    "submitted_version_id" UUID,
    "submitted_by" UUID,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "popups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storefront"."popup_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "popup_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "format" TEXT NOT NULL,
    "internal_name" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "targeting" JSONB NOT NULL,
    "timing" JSONB NOT NULL,
    "priority" INTEGER NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMPTZ(6),

    CONSTRAINT "popup_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "popups_market_id_created_at_id_idx" ON "storefront"."popups"("market_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "popups_market_id_state_ends_at_idx" ON "storefront"."popups"("market_id", "state", "ends_at");

-- CreateIndex
CREATE UNIQUE INDEX "popups_market_id_id_key" ON "storefront"."popups"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "popup_versions_market_id_popup_id_id_key" ON "storefront"."popup_versions"("market_id", "popup_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "popup_versions_market_id_popup_id_version_no_key" ON "storefront"."popup_versions"("market_id", "popup_id", "version_no");

-- AddForeignKey
ALTER TABLE "storefront"."popups" ADD CONSTRAINT "popups_market_id_id_live_version_id_fkey" FOREIGN KEY ("market_id", "id", "live_version_id") REFERENCES "storefront"."popup_versions"("market_id", "popup_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."popups" ADD CONSTRAINT "popups_market_id_id_draft_version_id_fkey" FOREIGN KEY ("market_id", "id", "draft_version_id") REFERENCES "storefront"."popup_versions"("market_id", "popup_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."popups" ADD CONSTRAINT "popups_market_id_id_submitted_version_id_fkey" FOREIGN KEY ("market_id", "id", "submitted_version_id") REFERENCES "storefront"."popup_versions"("market_id", "popup_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."popup_versions" ADD CONSTRAINT "popup_versions_market_id_popup_id_fkey" FOREIGN KEY ("market_id", "popup_id") REFERENCES "storefront"."popups"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: value checks. The content schema, the targeting rules, the site-path allow-list and
-- the page scopes are checked by the application; the database keeps the closed formats and states,
-- key formats, the window (end required, at most 2160 hours = 90 days after the start, in absolute
-- time so a daylight-saving change cannot move it), the priority range and the basic limits of the
-- JSON, as defence in depth.
ALTER TABLE "storefront"."popups"
  ADD CONSTRAINT "popups_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "popups_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "popups_format_check" CHECK ("format" IN ('modal', 'top-bar')),
  ADD CONSTRAINT "popups_state_check" CHECK ("state" IN ('draft', 'approved', 'paused', 'archived')),
  ADD CONSTRAINT "popups_internal_name_check" CHECK (char_length("internal_name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "popups_priority_check" CHECK ("priority" BETWEEN 1 AND 100),
  ADD CONSTRAINT "popups_window_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" <= "starts_at" + interval '2160 hours'),
  ADD CONSTRAINT "popups_live_check" CHECK (
    ("state" IN ('approved', 'paused') AND "live_version_id" IS NOT NULL)
    OR ("state" = 'draft' AND "live_version_id" IS NULL)
    OR "state" = 'archived'),
  ADD CONSTRAINT "popups_submitted_check" CHECK (
    ("submitted_version_id" IS NULL) = ("submitted_by" IS NULL));

ALTER TABLE "storefront"."popup_versions"
  ADD CONSTRAINT "popup_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "popup_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- At most 100 versions per popup (the application's MAX_VERSIONS_PER_POPUP); raising the cap needs
  -- a migration. After 100 saves the editor copies the popup into a new one.
  ADD CONSTRAINT "popup_versions_version_no_check" CHECK ("version_no" BETWEEN 1 AND 100),
  ADD CONSTRAINT "popup_versions_format_check" CHECK ("format" IN ('modal', 'top-bar')),
  ADD CONSTRAINT "popup_versions_internal_name_check" CHECK (char_length("internal_name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "popup_versions_priority_check" CHECK ("priority" BETWEEN 1 AND 100),
  ADD CONSTRAINT "popup_versions_content_check" CHECK (
    jsonb_typeof("content") = 'object'
    AND octet_length("content"::text) <= 8192
    AND "content" ? 'headline'
    AND jsonb_typeof("content" -> 'headline') = 'string'
    AND char_length("content" ->> 'headline') BETWEEN 1 AND 60
    AND "content" ? 'ctaLabel'
    AND jsonb_typeof("content" -> 'ctaLabel') = 'string'
    AND char_length("content" ->> 'ctaLabel') BETWEEN 1 AND 24
    AND "content" ? 'ctaPath'
    AND jsonb_typeof("content" -> 'ctaPath') = 'string'
    AND ("content" ->> 'ctaPath') ~ '^/'
    AND ("content" ->> 'ctaPath') !~ '^//'
    AND char_length("content" ->> 'ctaPath') <= 200
    AND (NOT "content" ? 'body' OR (jsonb_typeof("content" -> 'body') = 'string'
      AND char_length("content" ->> 'body') <= 160))),
  ADD CONSTRAINT "popup_versions_targeting_check" CHECK (
    jsonb_typeof("targeting") = 'object' AND octet_length("targeting"::text) <= 4096),
  ADD CONSTRAINT "popup_versions_timing_check" CHECK (
    jsonb_typeof("timing") = 'object' AND octet_length("timing"::text) <= 512),
  ADD CONSTRAINT "popup_versions_window_check" CHECK (
    "ends_at" > "starts_at" AND "ends_at" <= "starts_at" + interval '2160 hours'),
  ADD CONSTRAINT "popup_versions_approved_check" CHECK (
    ("approved_by" IS NULL) = ("approved_at" IS NULL));

-- Hand-written: the approval stamp is write-once. The trigger fires for every role, the owner
-- included; it is a trigger function, so it gets no grant (platform.md 10.2). A row whose approval
-- is not yet stamped may be stamped; after that, no UPDATE of it is allowed at all.
CREATE FUNCTION "storefront"."popup_versions_reject_after_approval"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."approved_at" IS NOT NULL THEN
    RAISE EXCEPTION 'storefront.popup_versions: an approved version is final, % is not allowed', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "popup_versions_write_once_approval"
  BEFORE UPDATE ON "storefront"."popup_versions"
  FOR EACH ROW EXECUTE FUNCTION "storefront"."popup_versions_reject_after_approval"();

-- Grants. A popup is created and changed, never deleted (archived instead); its format never
-- changes after the first version is approved by the application, and the column is not updatable
-- here. A version is insert-only: only its approval stamp may be written.
GRANT USAGE ON SCHEMA "storefront" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("internal_name", "state", "starts_at", "ends_at", "priority", "live_version_id", "draft_version_id", "submitted_version_id", "submitted_by", "updated_at", "updated_by", "row_version") ON TABLE "storefront"."popups" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("approved_by", "approved_at") ON TABLE "storefront"."popup_versions" TO "mondapac_app";
