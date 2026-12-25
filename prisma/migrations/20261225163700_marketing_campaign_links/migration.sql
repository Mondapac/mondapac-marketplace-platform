-- Campaign links and partner codes (marketing plan PR 4.3; docs/modules/marketing/notes.md): the
-- links of a campaign and how often each was opened a day, whose code a promotion of the campaign
-- is, and where each order came from. New empty tables only: marketing.campaigns is referenced (a
-- short lock for the foreign keys), nothing is rewritten.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "marketing"."campaign_links" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campaign_id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL,
    "version" INTEGER NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."campaign_link_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "link_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "opens" INTEGER NOT NULL,

    CONSTRAINT "campaign_link_days_pkey" PRIMARY KEY ("market_id","link_id","day")
);

-- CreateTable
CREATE TABLE "marketing"."campaign_partners" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campaign_id" UUID NOT NULL,
    "promotion_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "created_by_account_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing"."order_sources" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "order_id" UUID NOT NULL,
    "partner_id" UUID,
    "link_id" UUID,
    "link_opened_at" TIMESTAMPTZ(3),
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "order_sources_pkey" PRIMARY KEY ("market_id","order_id")
);

-- CreateIndex
CREATE INDEX "campaign_links_market_id_campaign_id_idx" ON "marketing"."campaign_links"("market_id", "campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_links_market_id_id_key" ON "marketing"."campaign_links"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_links_market_id_slug_key" ON "marketing"."campaign_links"("market_id", "slug");

-- CreateIndex
CREATE INDEX "campaign_partners_market_id_campaign_id_idx" ON "marketing"."campaign_partners"("market_id", "campaign_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_partners_market_id_id_key" ON "marketing"."campaign_partners"("market_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_partners_market_id_promotion_id_key" ON "marketing"."campaign_partners"("market_id", "promotion_id");

-- CreateIndex
CREATE INDEX "order_sources_market_id_partner_id_recorded_at_idx" ON "marketing"."order_sources"("market_id", "partner_id", "recorded_at");

-- CreateIndex
CREATE INDEX "order_sources_market_id_link_id_recorded_at_idx" ON "marketing"."order_sources"("market_id", "link_id", "recorded_at");

-- AddForeignKey
ALTER TABLE "marketing"."campaign_links" ADD CONSTRAINT "campaign_links_market_id_campaign_id_fkey" FOREIGN KEY ("market_id", "campaign_id") REFERENCES "marketing"."campaigns"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."campaign_link_days" ADD CONSTRAINT "campaign_link_days_market_id_link_id_fkey" FOREIGN KEY ("market_id", "link_id") REFERENCES "marketing"."campaign_links"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."campaign_partners" ADD CONSTRAINT "campaign_partners_market_id_campaign_id_fkey" FOREIGN KEY ("market_id", "campaign_id") REFERENCES "marketing"."campaigns"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."order_sources" ADD CONSTRAINT "order_sources_market_id_partner_id_fkey" FOREIGN KEY ("market_id", "partner_id") REFERENCES "marketing"."campaign_partners"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "marketing"."order_sources" ADD CONSTRAINT "order_sources_market_id_link_id_fkey" FOREIGN KEY ("market_id", "link_id") REFERENCES "marketing"."campaign_links"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: scope, shape and state checks.
ALTER TABLE "marketing"."campaign_links"
  ADD CONSTRAINT "campaign_links_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_links_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_links_slug_check" CHECK (char_length("slug") BETWEEN 3 AND 40 AND "slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  ADD CONSTRAINT "campaign_links_label_check" CHECK (char_length("label") BETWEEN 1 AND 60),
  -- A path of our own site: never `//host`, a scheme or a backslash.
  ADD CONSTRAINT "campaign_links_path_check" CHECK (char_length("path") <= 300 AND "path" ~ '^/([^/\\[:cntrl:][:space:]][^\\[:cntrl:][:space:]]*)?$'),
  ADD CONSTRAINT "campaign_links_version_check" CHECK ("version" >= 1);

ALTER TABLE "marketing"."campaign_link_days"
  ADD CONSTRAINT "campaign_link_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_link_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_link_days_opens_check" CHECK ("opens" >= 1);

ALTER TABLE "marketing"."campaign_partners"
  ADD CONSTRAINT "campaign_partners_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "campaign_partners_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "campaign_partners_name_check" CHECK (char_length("name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "campaign_partners_version_check" CHECK ("version" >= 1);

ALTER TABLE "marketing"."order_sources"
  ADD CONSTRAINT "order_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "order_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "order_sources_some_source_check" CHECK ("partner_id" IS NOT NULL OR "link_id" IS NOT NULL),
  ADD CONSTRAINT "order_sources_link_opened_at_check" CHECK (("link_id" IS NULL) = ("link_opened_at" IS NULL));

-- Grants: a link's address, campaign and creator never change, nor does whose promotion a partner
-- code is; opens are only added to; where an order came from is written once.
GRANT SELECT, INSERT, DELETE, UPDATE ("label", "path", "active", "version", "updated_at")
  ON TABLE "marketing"."campaign_links" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("opens") ON TABLE "marketing"."campaign_link_days" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE, UPDATE ("name", "version", "updated_at")
  ON TABLE "marketing"."campaign_partners" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "marketing"."order_sources" TO "mondapac_app";
