-- Campaign emails (marketing plan PR 5.3; docs/modules/marketing/campaign-emails.md): the emails of
-- a campaign, and what became of each customer of a send, written before the mail leaves so nobody
-- gets it twice. New empty tables: marketing.campaigns and marketing.campaign_links are referenced
-- (a short lock for the foreign keys), nothing is rewritten. The last statement lets the shared
-- counters keep the samples an admin sends themselves.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."campaign_emails" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campaign_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "texts" JSONB NOT NULL,
    "link_id" UUID NOT NULL,
    "group_id" UUID,
    "status" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "content_version" INTEGER NOT NULL,
    "counted_mode" TEXT,
    "counted_content_version" INTEGER,
    "counted_audience" INTEGER,
    "counted_group_version" INTEGER,
    "counted_at" TIMESTAMPTZ(3),
    "sample_content_version" INTEGER,
    "sample_link_path" TEXT,
    "sample_at" TIMESTAMPTZ(3),
    "send_at" TIMESTAMPTZ(3),
    "send_by" TIMESTAMPTZ(3),
    "audience_limit" INTEGER,
    "last_edited_by_account_id" UUID NOT NULL,
    "scheduled_by_account_id" UUID,
    "approved_by_account_id" UUID,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "halt_reason" TEXT,
    "cursor_account_id" UUID,
    "progress_at" TIMESTAMPTZ(3),
    "results" JSONB,
    "next_work_at" TIMESTAMPTZ(3),
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_emails_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."campaign_email_recipients" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "email_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "state" TEXT NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_email_recipients_pkey" PRIMARY KEY ("market_id","email_id","account_id")
);

-- CreateIndex
CREATE INDEX "campaign_emails_market_id_campaign_id_idx" ON "marketing"."campaign_emails"("market_id", "campaign_id");

-- CreateIndex
CREATE INDEX "campaign_emails_market_id_link_id_idx" ON "marketing"."campaign_emails"("market_id", "link_id");

-- CreateIndex
CREATE INDEX "campaign_emails_market_id_next_work_at_idx" ON "marketing"."campaign_emails"("market_id", "next_work_at");

-- CreateIndex
CREATE INDEX "campaign_emails_market_id_send_at_idx" ON "marketing"."campaign_emails"("market_id", "send_at");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_emails_market_id_id_key" ON "marketing"."campaign_emails"("market_id", "id");

-- AddForeignKey
ALTER TABLE "marketing"."campaign_emails" ADD CONSTRAINT "campaign_emails_market_id_campaign_id_fkey" FOREIGN KEY ("market_id", "campaign_id") REFERENCES "marketing"."campaigns"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."campaign_emails" ADD CONSTRAINT "campaign_emails_market_id_link_id_fkey" FOREIGN KEY ("market_id", "link_id") REFERENCES "marketing"."campaign_links"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."campaign_email_recipients" ADD CONSTRAINT "campaign_email_recipients_market_id_email_id_fkey" FOREIGN KEY ("market_id", "email_id") REFERENCES "marketing"."campaign_emails"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope, shape and state checks.
ALTER TABLE "marketing"."campaign_emails"
  ADD CONSTRAINT "campaign_emails_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_emails_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_emails_kind_check" CHECK ("kind" IN ('offers', 'news')),
  ADD CONSTRAINT "campaign_emails_texts_check" CHECK (jsonb_typeof("texts") = 'object' AND pg_column_size("texts") <= 65536),
  ADD CONSTRAINT "campaign_emails_status_check" CHECK ("status" IN ('DRAFT', 'SCHEDULED', 'AWAITING_APPROVAL', 'SENDING', 'SENT', 'STOPPED')),
  ADD CONSTRAINT "campaign_emails_halt_reason_check" CHECK ("halt_reason" IN ('stopped-by-admin', 'campaign-changed', 'link-changed', 'group-changed', 'mode-changed', 'audience-grew', 'time-over')),
  ADD CONSTRAINT "campaign_emails_version_check" CHECK ("version" >= 1 AND "content_version" >= 1),
  ADD CONSTRAINT "campaign_emails_count_check" CHECK (
    num_nulls("counted_at", "counted_mode", "counted_content_version", "counted_audience") IN (0, 4)
    AND "counted_mode" IN ('test', 'live')
    AND ("counted_audience" IS NULL OR "counted_audience" >= 0)
    AND ("counted_group_version" IS NULL OR "counted_at" IS NOT NULL)),
  ADD CONSTRAINT "campaign_emails_sample_check" CHECK (
    num_nulls("sample_at", "sample_content_version", "sample_link_path") IN (0, 3)),
  -- One person never sends to many alone: who approves neither wrote it last nor scheduled it.
  ADD CONSTRAINT "campaign_emails_second_person_check" CHECK (
    "approved_by_account_id" IS NULL
    OR ("scheduled_by_account_id" IS NOT NULL
        AND "approved_by_account_id" <> "scheduled_by_account_id"
        AND "approved_by_account_id" <> "last_edited_by_account_id")),
  -- What goes out was counted, tested and scheduled, with a limit and an end.
  ADD CONSTRAINT "campaign_emails_ready_check" CHECK (
    "status" NOT IN ('SCHEDULED', 'SENDING')
    OR num_nulls("send_at", "send_by", "audience_limit", "scheduled_by_account_id", "counted_at", "sample_at") = 0),
  -- What waits for a second person says who scheduled it: that person may not approve.
  ADD CONSTRAINT "campaign_emails_waiting_check" CHECK (
    "status" <> 'AWAITING_APPROVAL'
    OR num_nulls("send_at", "scheduled_by_account_id", "counted_at", "sample_at") = 0),
  ADD CONSTRAINT "campaign_emails_audience_limit_check" CHECK ("audience_limit" >= 0),
  ADD CONSTRAINT "campaign_emails_started_check" CHECK (
    ("status" NOT IN ('SENDING', 'SENT') OR "started_at" IS NOT NULL)
    AND ("status" NOT IN ('DRAFT', 'SCHEDULED') OR "started_at" IS NULL)),
  ADD CONSTRAINT "campaign_emails_finished_check" CHECK (("finished_at" IS NOT NULL) = ("status" IN ('SENT', 'STOPPED'))),
  ADD CONSTRAINT "campaign_emails_results_check" CHECK ("results" IS NULL OR ("finished_at" IS NOT NULL AND jsonb_typeof("results") = 'object'));

ALTER TABLE "marketing"."campaign_email_recipients"
  ADD CONSTRAINT "campaign_email_recipients_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_email_recipients_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_email_recipients_state_check" CHECK ("state" IN ('TAKEN', 'SENT', 'HELD_OUT', 'WEEKLY_LIMIT', 'NO_CONSENT', 'NO_ADDRESS', 'FAILED'));

-- Grants: an email never moves to another campaign, nor does its creator change; of a recipient
-- only the state does.
GRANT SELECT, INSERT, DELETE, UPDATE (
    "kind", "texts", "link_id", "group_id", "status", "version", "content_version",
    "counted_mode", "counted_content_version", "counted_audience", "counted_group_version",
    "counted_at", "sample_content_version", "sample_link_path", "sample_at", "send_at", "send_by",
    "audience_limit", "last_edited_by_account_id", "scheduled_by_account_id",
    "approved_by_account_id", "started_at", "finished_at", "halt_reason", "cursor_account_id",
    "progress_at", "results", "next_work_at", "updated_at")
  ON TABLE "marketing"."campaign_emails" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("state")
  ON TABLE "marketing"."campaign_email_recipients" TO "mondapac_app";

-- The samples an admin sends themselves are counted per hour (class campaign-email-sample). The
-- next migration validates the CHECK, so this one does not read the table under its lock.
ALTER TABLE "platform"."rate_limit_counters"
  DROP CONSTRAINT "rate_limit_counters_key_check",
  ADD CONSTRAINT "rate_limit_counters_key_check"
    CHECK ("key" ~ '^(anonymous-identity|public-media|public-search|public-catalogue|public-showcases|default|assistant-message|checkout-payment|admin-customer-password-reset|admin-customer-pii-reveal|assistant-photo|campaign-email-sample):[0-9a-f]{64}$') NOT VALID;
