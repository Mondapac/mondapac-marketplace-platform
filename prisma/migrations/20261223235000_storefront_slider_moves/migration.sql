-- Slider design v5, section 11, PR 1.4: today's slides moved into sliders, once per Market. The
-- row says the move is done (a rerun changes nothing), which slider is Home top, and when: a home
-- version, a schedule or a saved layout from before `moved_at` carries no slider module, so a
-- restore or a scheduled publish of one puts Home top back at the top. The old slide tables are not
-- touched, so the release before this one still reads them.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."slider_moves" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "home_slider_id" UUID,
    "home_version_no" INTEGER,
    "slider_count" SMALLINT NOT NULL,
    "slide_count" SMALLINT NOT NULL,
    "skipped_count" SMALLINT NOT NULL,
    "moved_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "slider_moves_pkey" PRIMARY KEY ("market_id")
);

-- Hand-written checks: the same key formats as the slider tables, and counts that fit a Market.
ALTER TABLE "storefront"."slider_moves"
  ADD CONSTRAINT "slider_moves_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_moves_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "slider_moves_home_version_no_check" CHECK ("home_version_no" IS NULL OR "home_version_no" >= 1),
  ADD CONSTRAINT "slider_moves_home_check" CHECK ("home_version_no" IS NULL OR "home_slider_id" IS NOT NULL),
  ADD CONSTRAINT "slider_moves_slider_count_check" CHECK ("slider_count" BETWEEN 0 AND 6),
  ADD CONSTRAINT "slider_moves_slide_count_check" CHECK ("slide_count" BETWEEN 0 AND 180),
  ADD CONSTRAINT "slider_moves_skipped_count_check" CHECK ("skipped_count" >= 0);

-- AddForeignKey: Home top is a slider of the same Market.
ALTER TABLE "storefront"."slider_moves"
  ADD CONSTRAINT "slider_moves_market_id_home_slider_id_fkey"
  FOREIGN KEY ("market_id", "home_slider_id")
  REFERENCES "storefront"."sliders" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: written once per Market, never changed or removed by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."slider_moves" TO "mondapac_app";
