-- Members of plans (membership plan v5.2 sections 6 and 17, build PR 0.2): the ways in of a member,
-- the plan the last evaluation found, and the history of plan changes. New empty tables; the foreign
-- keys lock only the plan builder's tables, for a moment. The worker job
-- `memberships.seed-seller-plans` copies `seller_plans` here; that table stays and is still written.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "memberships"."member_sources" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "program_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "plan_version_id" UUID,
    "kind" VARCHAR(16) NOT NULL,
    "starts_at" TIMESTAMPTZ(6) NOT NULL,
    "ends_at" TIMESTAMPTZ(6),
    "reason" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by_account_id" UUID,
    "ended_at" TIMESTAMPTZ(6),
    "ended_reason" VARCHAR(16),

    CONSTRAINT "member_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "memberships"."members" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "member_id" UUID NOT NULL,
    "program_id" UUID NOT NULL,
    "plan_id" UUID,
    "source_kind" VARCHAR(16),
    "plan_since" TIMESTAMPTZ(6),
    "until" TIMESTAMPTZ(6),
    "review_at" TIMESTAMPTZ(6),
    "evaluated_at" TIMESTAMPTZ(6) NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "members_pkey" PRIMARY KEY ("market_id","member_id","program_id")
);

-- CreateTable
CREATE TABLE "memberships"."member_changes" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "program_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "from_plan_id" UUID,
    "to_plan_id" UUID,
    "source_kind" VARCHAR(16),
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "by_account_id" UUID,

    CONSTRAINT "member_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "member_sources_market_id_member_id_program_id_idx" ON "memberships"."member_sources"("market_id", "member_id", "program_id");

-- CreateIndex
CREATE INDEX "members_market_id_review_at_idx" ON "memberships"."members"("market_id", "review_at");

-- CreateIndex
CREATE INDEX "members_market_id_program_id_evaluated_at_idx" ON "memberships"."members"("market_id", "program_id", "evaluated_at");

-- CreateIndex
CREATE INDEX "member_changes_market_id_member_id_program_id_changed_at_idx" ON "memberships"."member_changes"("market_id", "member_id", "program_id", "changed_at");

-- AddForeignKey
ALTER TABLE "memberships"."member_sources" ADD CONSTRAINT "member_sources_market_id_program_id_fkey" FOREIGN KEY ("market_id", "program_id") REFERENCES "memberships"."programs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_sources" ADD CONSTRAINT "member_sources_market_id_plan_id_fkey" FOREIGN KEY ("market_id", "plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_sources" ADD CONSTRAINT "member_sources_market_id_plan_version_id_fkey" FOREIGN KEY ("market_id", "plan_version_id") REFERENCES "memberships"."plan_versions"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."members" ADD CONSTRAINT "members_market_id_program_id_fkey" FOREIGN KEY ("market_id", "program_id") REFERENCES "memberships"."programs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."members" ADD CONSTRAINT "members_market_id_plan_id_fkey" FOREIGN KEY ("market_id", "plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_changes" ADD CONSTRAINT "member_changes_market_id_program_id_fkey" FOREIGN KEY ("market_id", "program_id") REFERENCES "memberships"."programs"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_changes" ADD CONSTRAINT "member_changes_market_id_from_plan_id_fkey" FOREIGN KEY ("market_id", "from_plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "memberships"."member_changes" ADD CONSTRAINT "member_changes_market_id_to_plan_id_fkey" FOREIGN KEY ("market_id", "to_plan_id") REFERENCES "memberships"."plans"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;


-- Hand-written: scope and value checks.
ALTER TABLE "memberships"."member_sources"
  ADD CONSTRAINT "member_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "member_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "member_sources_kind_check" CHECK ("kind" IN ('orders', 'pass', 'admin', 'invite')),
  -- A level reached by conditions keeps the version it was reached with.
  ADD CONSTRAINT "member_sources_version_check" CHECK ("kind" <> 'orders' OR "plan_version_id" IS NOT NULL),
  ADD CONSTRAINT "member_sources_period_check" CHECK ("ends_at" > "starts_at"),
  ADD CONSTRAINT "member_sources_reason_check" CHECK (char_length("reason") BETWEEN 1 AND 500 AND "reason" = btrim("reason")),
  ADD CONSTRAINT "member_sources_ended_check" CHECK (
    ("ended_at" IS NULL AND "ended_reason" IS NULL)
    OR ("ended_at" IS NOT NULL AND "ended_reason" IS NOT NULL
        AND "ended_reason" IN ('renewed', 'not-met', 'expired', 'refunded', 'replaced')));

ALTER TABLE "memberships"."members"
  ADD CONSTRAINT "members_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "members_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "members_plan_check" CHECK (
    ("plan_id" IS NULL AND "source_kind" IS NULL AND "plan_since" IS NULL AND "until" IS NULL)
    OR ("plan_id" IS NOT NULL AND "plan_since" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'admin', 'invite', 'default'))),
  ADD CONSTRAINT "members_version_check" CHECK ("version" >= 1);

ALTER TABLE "memberships"."member_changes"
  ADD CONSTRAINT "member_changes_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "member_changes_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "member_changes_plans_check" CHECK ("from_plan_id" IS DISTINCT FROM "to_plan_id"),
  ADD CONSTRAINT "member_changes_source_kind_check" CHECK (
    ("to_plan_id" IS NULL AND "source_kind" IS NULL)
    OR ("to_plan_id" IS NOT NULL AND "source_kind" IS NOT NULL
        AND "source_kind" IN ('orders', 'pass', 'admin', 'invite', 'default')));

-- One open level per plan, and one open grant by an admin per program: a second is a race lost.
-- Passes may follow one another, so several may be open.
CREATE UNIQUE INDEX "member_sources_one_open_level_idx"
  ON "memberships"."member_sources" ("market_id", "member_id", "program_id", "plan_id")
  WHERE "ended_at" IS NULL AND "kind" = 'orders';
CREATE UNIQUE INDEX "member_sources_one_open_grant_idx"
  ON "memberships"."member_sources" ("market_id", "member_id", "program_id")
  WHERE "ended_at" IS NULL AND "kind" = 'admin';

-- An ended way in is history.
CREATE FUNCTION "memberships"."member_sources_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF OLD."ended_at" IS NOT NULL THEN
    RAISE EXCEPTION 'memberships.member_sources: an ended source never changes'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "member_sources_guard" BEFORE UPDATE ON "memberships"."member_sources"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."member_sources_guard"();

-- The history of plan changes is append only.
CREATE FUNCTION "memberships"."member_changes_guard"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  RAISE EXCEPTION 'memberships.member_changes: a change is never edited'
    USING ERRCODE = 'restrict_violation';
END; $$;
CREATE TRIGGER "member_changes_guard" BEFORE UPDATE ON "memberships"."member_changes"
  FOR EACH ROW EXECUTE FUNCTION "memberships"."member_changes_guard"();

-- Grants. Of a source only its end is written; the member row is overwritten by each evaluation;
-- DELETE only for a buyer's account erasure.
GRANT SELECT, INSERT, DELETE, UPDATE ("ended_at", "ended_reason")
  ON TABLE "memberships"."member_sources" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("plan_id", "source_kind", "plan_since", "until", "review_at",
    "evaluated_at", "version")
  ON TABLE "memberships"."members" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "memberships"."member_changes" TO "mondapac_app";
