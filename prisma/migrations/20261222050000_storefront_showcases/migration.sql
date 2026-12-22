-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Showcases («ویترین», design v5, john's «ساخت» 22 Dec 2026): a library of product, brand and
-- category displays. A showcase has one draft version, changed in place until it is published,
-- then frozen for good; the live version is the one buyers see. The window lives on the showcase
-- only (Mojtaba's review, "better" 2): Scheduled and Ended are derived from it and the clock.
-- The chosen, pinned and left-out items of a version are rows, not JSON (review, "better" 3).
-- The pages a showcase is placed on are a projection of the page versions, written in the page's
-- own save transaction (review, "must" 2), so "Used on", the 8-per-page cap and the archive guard
-- read rows, never JSON.

-- CreateTable
CREATE TABLE "storefront"."showcases" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "internal_name" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "starts_at" TIMESTAMPTZ(6),
    "ends_at" TIMESTAMPTZ(6),
    "live_version_id" UUID,
    "draft_version_id" UUID,
    "state_counter" INTEGER NOT NULL DEFAULT 0,
    "published_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "showcases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storefront"."showcase_versions" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "showcase_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "layout" TEXT NOT NULL,
    "source_kind" TEXT NOT NULL,
    "config" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(6),
    "published_by" UUID,

    CONSTRAINT "showcase_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storefront"."showcase_version_items" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "showcase_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "role" TEXT NOT NULL,
    "target_type" TEXT NOT NULL,
    "target_id" UUID NOT NULL,
    "position" SMALLINT NOT NULL,

    CONSTRAINT "showcase_version_items_pkey" PRIMARY KEY ("market_id","version_id","role","target_id")
);

-- CreateTable
CREATE TABLE "storefront"."showcase_placements" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "showcase_id" UUID NOT NULL,
    "page_id" UUID NOT NULL,
    "page_version_id" UUID NOT NULL,
    "version_state" TEXT NOT NULL,
    "slot_key" TEXT NOT NULL,
    "placement_id" TEXT NOT NULL,
    "sort_order" SMALLINT NOT NULL,
    "enabled" BOOLEAN NOT NULL,

    CONSTRAINT "showcase_placements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "page_versions_market_id_page_id_id_key" ON "storefront"."page_versions"("market_id", "page_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "showcases_market_id_id_key" ON "storefront"."showcases"("market_id", "id");

-- CreateIndex
CREATE INDEX "showcases_market_id_created_at_id_idx" ON "storefront"."showcases"("market_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "showcase_versions_market_id_showcase_id_id_key" ON "storefront"."showcase_versions"("market_id", "showcase_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "showcase_versions_market_id_showcase_id_version_no_key" ON "storefront"."showcase_versions"("market_id", "showcase_id", "version_no");

-- CreateIndex
CREATE INDEX "showcase_version_items_market_id_target_type_target_id_idx" ON "storefront"."showcase_version_items"("market_id", "target_type", "target_id");

-- CreateIndex
CREATE INDEX "showcase_version_items_market_id_showcase_id_version_id_idx" ON "storefront"."showcase_version_items"("market_id", "showcase_id", "version_id");

-- CreateIndex
CREATE UNIQUE INDEX "showcase_placements_market_id_page_version_id_placement_id_key" ON "storefront"."showcase_placements"("market_id", "page_version_id", "placement_id");

-- CreateIndex
CREATE INDEX "showcase_placements_market_id_showcase_id_version_state_idx" ON "storefront"."showcase_placements"("market_id", "showcase_id", "version_state");

-- CreateIndex
CREATE INDEX "showcase_placements_market_id_page_id_idx" ON "storefront"."showcase_placements"("market_id", "page_id");

-- AddForeignKey
ALTER TABLE "storefront"."showcases" ADD CONSTRAINT "showcases_market_id_id_live_version_id_fkey" FOREIGN KEY ("market_id", "id", "live_version_id") REFERENCES "storefront"."showcase_versions"("market_id", "showcase_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcases" ADD CONSTRAINT "showcases_market_id_id_draft_version_id_fkey" FOREIGN KEY ("market_id", "id", "draft_version_id") REFERENCES "storefront"."showcase_versions"("market_id", "showcase_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcase_versions" ADD CONSTRAINT "showcase_versions_market_id_showcase_id_fkey" FOREIGN KEY ("market_id", "showcase_id") REFERENCES "storefront"."showcases"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcase_version_items" ADD CONSTRAINT "showcase_version_items_market_id_showcase_id_version_id_fkey" FOREIGN KEY ("market_id", "showcase_id", "version_id") REFERENCES "storefront"."showcase_versions"("market_id", "showcase_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcase_placements" ADD CONSTRAINT "showcase_placements_market_id_showcase_id_fkey" FOREIGN KEY ("market_id", "showcase_id") REFERENCES "storefront"."showcases"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcase_placements" ADD CONSTRAINT "showcase_placements_market_id_page_id_fkey" FOREIGN KEY ("market_id", "page_id") REFERENCES "storefront"."pages"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."showcase_placements" ADD CONSTRAINT "showcase_placements_market_id_page_id_page_version_id_fkey" FOREIGN KEY ("market_id", "page_id", "page_version_id") REFERENCES "storefront"."page_versions"("market_id", "page_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Hand-written: value checks. The settings schema per content and layout, the title rules and the
-- colour contrast are checked by the application; the database keeps the closed contents, states,
-- layouts and sources, the key formats, the window, the version cap and the JSON's basic shape and
-- size, as defence in depth.
ALTER TABLE "storefront"."showcases"
  ADD CONSTRAINT "showcases_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "showcases_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "showcases_content_check" CHECK ("content" IN ('product', 'brand', 'category')),
  ADD CONSTRAINT "showcases_state_check" CHECK ("state" IN ('draft', 'live', 'paused', 'archived')),
  ADD CONSTRAINT "showcases_internal_name_check" CHECK (char_length("internal_name") BETWEEN 1 AND 80),
  ADD CONSTRAINT "showcases_window_check" CHECK (
    "starts_at" IS NULL OR "ends_at" IS NULL OR "ends_at" > "starts_at"),
  ADD CONSTRAINT "showcases_state_counter_check" CHECK ("state_counter" >= 0),
  -- Live and paused showcases have a live version; a never-published draft has none.
  ADD CONSTRAINT "showcases_live_check" CHECK (
    ("state" IN ('live', 'paused') AND "live_version_id" IS NOT NULL AND "published_at" IS NOT NULL)
    OR ("state" = 'draft' AND "live_version_id" IS NULL AND "published_at" IS NULL)
    OR "state" = 'archived'),
  -- The draft is never the live version (a publish moves the pointer and clears the draft).
  ADD CONSTRAINT "showcases_draft_not_live_check" CHECK (
    "draft_version_id" IS NULL OR "live_version_id" IS NULL OR "draft_version_id" <> "live_version_id");

ALTER TABLE "storefront"."showcase_versions"
  ADD CONSTRAINT "showcase_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "showcase_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  -- At most 500 versions per showcase (the application's MAX_VERSIONS_PER_SHOWCASE): a version is
  -- made only by a publish (the draft changes in place), so the cap is 500 publishes.
  ADD CONSTRAINT "showcase_versions_version_no_check" CHECK ("version_no" BETWEEN 1 AND 500),
  ADD CONSTRAINT "showcase_versions_layout_check" CHECK (
    "layout" IN ('carousel', 'grid', 'ranked-list', 'deal-band', 'tile-row')),
  ADD CONSTRAINT "showcase_versions_source_kind_check" CHECK ("source_kind" IN (
    'specials', 'bestsellers', 'new-arrivals', 'top-rated', 'category', 'brand', 'seller',
    'chosen', 'page-context', 'bestselling', 'subcategories')),
  ADD CONSTRAINT "showcase_versions_config_check" CHECK (
    jsonb_typeof("config") = 'object'
    AND octet_length("config"::text) <= 16384
    AND "config" ->> 'layout' = "layout"
    AND "config" -> 'source' ->> 'kind' = "source_kind"),
  ADD CONSTRAINT "showcase_versions_published_check" CHECK (
    ("published_at" IS NULL) = ("published_by" IS NULL));

ALTER TABLE "storefront"."showcase_version_items"
  ADD CONSTRAINT "showcase_version_items_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "showcase_version_items_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "showcase_version_items_role_check" CHECK ("role" IN ('chosen', 'pinned', 'excluded')),
  ADD CONSTRAINT "showcase_version_items_target_type_check" CHECK (
    "target_type" IN ('product', 'brand', 'category')),
  ADD CONSTRAINT "showcase_version_items_position_check" CHECK ("position" BETWEEN 0 AND 199);

ALTER TABLE "storefront"."showcase_placements"
  ADD CONSTRAINT "showcase_placements_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "showcase_placements_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "showcase_placements_version_state_check" CHECK ("version_state" IN ('draft', 'published')),
  ADD CONSTRAINT "showcase_placements_slot_key_check" CHECK ("slot_key" ~ '^[a-z][a-z0-9-]{0,39}$'),
  ADD CONSTRAINT "showcase_placements_placement_id_check" CHECK (char_length("placement_id") BETWEEN 1 AND 64),
  ADD CONSTRAINT "showcase_placements_sort_order_check" CHECK ("sort_order" BETWEEN 0 AND 99);

-- Hand-written: the buyer read of live showcases (the public route reads at most 8 ids, by key;
-- this keeps the "live now" scan of the health job small).
CREATE INDEX "showcases_live_idx" ON "storefront"."showcases" ("market_id", "ends_at") WHERE "state" = 'live';

-- Hand-written: a published version is final. The trigger fires for every role, the owner
-- included; it is a trigger function, so it gets no grant (platform.md 10.2). The draft row is
-- changed in place until the publish stamps it; after that no UPDATE or DELETE of it is allowed at
-- all (the app role holds no DELETE; this also stops the owner role).
CREATE FUNCTION "storefront"."showcase_versions_reject_after_publish"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."published_at" IS NOT NULL THEN
    RAISE EXCEPTION 'storefront.showcase_versions: a published version is final, % is not allowed', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END; $$;
CREATE TRIGGER "showcase_versions_final_after_publish"
  BEFORE UPDATE OR DELETE ON "storefront"."showcase_versions"
  FOR EACH ROW EXECUTE FUNCTION "storefront"."showcase_versions_reject_after_publish"();

-- Hand-written: the items of a published version are final too. A draft's items are replaced on
-- each save (delete and insert); once its version is published, neither is allowed.
CREATE FUNCTION "storefront"."showcase_version_items_reject_after_publish"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target_version UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD."version_id" ELSE NEW."version_id" END;
BEGIN
  IF EXISTS (
    SELECT 1 FROM "storefront"."showcase_versions" v
    WHERE v."id" = target_version AND v."published_at" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'storefront.showcase_version_items: the items of a published version are final, % is not allowed', TG_OP
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END; $$;
CREATE TRIGGER "showcase_version_items_final_after_publish"
  BEFORE INSERT OR DELETE ON "storefront"."showcase_version_items"
  FOR EACH ROW EXECUTE FUNCTION "storefront"."showcase_version_items_reject_after_publish"();

-- Hand-written: at most 8 showcases on one page version (john's design, section 6). The
-- application checks it first and holds the page row's lock (every change of a page locks it), so
-- two editors cannot both add the ninth; this is defence in depth for any other writer.
CREATE FUNCTION "storefront"."showcase_placements_cap"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM "storefront"."showcase_placements" p
      WHERE p."market_id" = NEW."market_id" AND p."page_version_id" = NEW."page_version_id") > 8 THEN
    RAISE EXCEPTION 'storefront.showcase_placements: a page holds at most 8 showcases'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END; $$;
CREATE TRIGGER "showcase_placements_at_most_8"
  AFTER INSERT ON "storefront"."showcase_placements"
  FOR EACH ROW EXECUTE FUNCTION "storefront"."showcase_placements_cap"();

-- Grants. A showcase is created and changed, never deleted (archived instead); its content type
-- never changes, and the column is not updatable. A version is inserted, and only a draft's
-- settings and stamps change (the trigger above refuses any change once it is published). Items
-- and placements are projections: inserted and deleted, never updated.
GRANT USAGE ON SCHEMA "storefront" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("internal_name", "state", "starts_at", "ends_at", "live_version_id", "draft_version_id", "state_counter", "published_at", "updated_at", "updated_by", "row_version") ON TABLE "storefront"."showcases" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("layout", "source_kind", "config", "updated_at", "updated_by", "published_at", "published_by") ON TABLE "storefront"."showcase_versions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_version_items" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_placements" TO "mondapac_app";
