-- Marketing plan PR 4.2 (docs/modules/marketing/notes.md): the landing pages, popups, slides and
-- showcases that belong to a campaign. One new empty table; the foreign key takes a short lock on
-- "marketing"."campaigns" and reads no row of it.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."campaign_contents" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campaign_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content_id" UUID NOT NULL,
    "slider_id" UUID,
    "added_at" TIMESTAMPTZ(3) NOT NULL,
    "added_by_account_id" UUID NOT NULL,

    CONSTRAINT "campaign_contents_pkey" PRIMARY KEY ("market_id","campaign_id","kind","content_id")
);

-- AddForeignKey
ALTER TABLE "marketing"."campaign_contents" ADD CONSTRAINT "campaign_contents_market_id_campaign_id_fkey" FOREIGN KEY ("market_id", "campaign_id") REFERENCES "marketing"."campaigns"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope and shape checks.
ALTER TABLE "marketing"."campaign_contents"
  ADD CONSTRAINT "campaign_contents_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_contents_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_contents_kind_check" CHECK ("kind" IN ('PAGE', 'POPUP', 'SLIDE', 'SHOWCASE')),
  ADD CONSTRAINT "campaign_contents_slider_id_check" CHECK (("kind" = 'SLIDE') = ("slider_id" IS NOT NULL));

-- Grants: a link is added or removed, never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "marketing"."campaign_contents" TO "mondapac_app";
