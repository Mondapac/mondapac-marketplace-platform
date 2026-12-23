-- Slider design v5, phase 1, PR 1.2: where the sliders are shown. One row per `slider` module of a
-- page's draft and published version, rewritten in the unit that writes the version, so a slider
-- that a page holds cannot be archived. The page itself keeps the module in `placements`.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."slider_placements" (
    "market_id" VARCHAR(8) NOT NULL,
    "page_version_id" UUID NOT NULL,
    "placement_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "slider_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "version_state" TEXT NOT NULL,
    "slot_key" TEXT NOT NULL,
    "sort_order" SMALLINT NOT NULL,
    "enabled" BOOLEAN NOT NULL,

    CONSTRAINT "slider_placements_pkey" PRIMARY KEY ("market_id","page_version_id","placement_id")
);

-- CreateIndex: the pages that hold a slider.
CREATE INDEX "slider_placements_market_id_slider_id_idx" ON "storefront"."slider_placements"("market_id", "slider_id");

-- CreateIndex: the rewrite of one page's rows.
CREATE INDEX "slider_placements_market_id_page_id_idx" ON "storefront"."slider_placements"("market_id", "page_id");

-- Hand-written checks: the same closed values and key formats as `showcase_placements`.
ALTER TABLE "storefront"."slider_placements"
  ADD CONSTRAINT "slider_placements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_placements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "slider_placements_version_state_check" CHECK ("version_state" IN ('draft', 'published')),
  ADD CONSTRAINT "slider_placements_slot_key_check" CHECK ("slot_key" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "slider_placements_placement_id_check" CHECK (char_length("placement_id") BETWEEN 1 AND 64),
  ADD CONSTRAINT "slider_placements_sort_order_check" CHECK ("sort_order" BETWEEN 0 AND 99);

-- AddForeignKey: a slider of the same Market.
ALTER TABLE "storefront"."slider_placements"
  ADD CONSTRAINT "slider_placements_market_id_slider_id_fkey"
  FOREIGN KEY ("market_id", "slider_id")
  REFERENCES "storefront"."sliders" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: a version of this page, in the same Market.
ALTER TABLE "storefront"."slider_placements"
  ADD CONSTRAINT "slider_placements_market_id_page_id_page_version_id_fkey"
  FOREIGN KEY ("market_id", "page_id", "page_version_id")
  REFERENCES "storefront"."page_versions" ("market_id", "page_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: the rows of a page are replaced, never changed.
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."slider_placements" TO "mondapac_app";
