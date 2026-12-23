-- CMS › Sliders (slider design v5, phase 1, PR 1.1): the sliders of the buyer site. A Market has at
-- most 100 sliders that are not archived; each is one document (its slides, in order) with draft,
-- submit, publish and restore. `slider_versions` is insert-only: every save, publish and restore
-- appends the next version. What acts at once, without a new version, is kept beside it: the pause
-- of the whole slider (`sliders.paused_at`) and the slides switched off (`slider_slide_states`).
-- `slider_images` names the library pictures of every version. Where a slider is shown (its
-- placements) comes with PR 1.2.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "storefront"."sliders" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slot" SMALLINT NOT NULL,
    "version" INTEGER NOT NULL,
    "published_version" INTEGER,
    "submitted_version" INTEGER,
    "submitted_at" TIMESTAMPTZ(6),
    "submitted_by" UUID,
    "paused_at" TIMESTAMPTZ(6),
    "archived_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL,
    "created_by" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by" UUID NOT NULL,
    "row_version" INTEGER NOT NULL,

    CONSTRAINT "sliders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "storefront"."slider_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "slider_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "kind" VARCHAR(9) NOT NULL,
    "document" JSONB NOT NULL,
    "restored_from" INTEGER,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "slider_versions_pkey" PRIMARY KEY ("market_id","slider_id","version")
);

-- CreateTable
CREATE TABLE "storefront"."slider_slide_states" (
    "market_id" VARCHAR(8) NOT NULL,
    "slider_id" UUID NOT NULL,
    "slide_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "slider_slide_states_pkey" PRIMARY KEY ("market_id","slider_id","slide_id")
);

-- CreateTable
CREATE TABLE "storefront"."slider_images" (
    "market_id" VARCHAR(8) NOT NULL,
    "slider_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "image_id" UUID NOT NULL,
    "tenant_id" TEXT NOT NULL,

    CONSTRAINT "slider_images_pkey" PRIMARY KEY ("market_id","slider_id","version","image_id")
);

-- CreateIndex: the target of the composite foreign keys (and of PR 1.2's placements), so a row can
-- never name a slider of another Market.
CREATE UNIQUE INDEX "sliders_market_id_id_key" ON "storefront"."sliders"("market_id", "id");

-- CreateIndex: which versions use a picture (before a picture may be deleted).
CREATE INDEX "slider_images_market_id_image_id_idx" ON "storefront"."slider_images"("market_id", "image_id");

-- Hand-written: a slider that is not archived holds one of 100 places, so the Market's limit holds
-- also when two admins add one at the same moment. Archiving frees the place.
CREATE UNIQUE INDEX "sliders_active_slot_key"
  ON "storefront"."sliders" ("market_id", "slot")
  WHERE "archived_at" IS NULL;

-- Hand-written: the version history of a slider reads its newest published rows.
CREATE INDEX "slider_versions_published_idx"
  ON "storefront"."slider_versions" ("market_id", "slider_id", "version" DESC)
  WHERE "kind" = 'published';

-- Hand-written checks: closed lists and bounds (the use case validates the document itself, at
-- most 64 KiB; JSONB prints with spaces, so the bound here is twice that).
ALTER TABLE "storefront"."sliders"
  ADD CONSTRAINT "sliders_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sliders_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sliders_name_check" CHECK (
    char_length("name") BETWEEN 1 AND 80 AND "name" !~ '[[:cntrl:]]'),
  ADD CONSTRAINT "sliders_slot_check" CHECK ("slot" BETWEEN 1 AND 100),
  ADD CONSTRAINT "sliders_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "sliders_published_version_check" CHECK (
    "published_version" IS NULL OR "published_version" BETWEEN 1 AND "version"),
  -- Who sent which version for approval, and when: all three or none.
  ADD CONSTRAINT "sliders_submitted_check" CHECK (
    ("submitted_version" IS NULL AND "submitted_at" IS NULL AND "submitted_by" IS NULL)
    OR ("submitted_version" BETWEEN 1 AND "version"
      AND "submitted_at" IS NOT NULL AND "submitted_by" IS NOT NULL)),
  -- Only a slider buyers could see can be paused.
  ADD CONSTRAINT "sliders_paused_check" CHECK (
    "paused_at" IS NULL OR "published_version" IS NOT NULL),
  -- A slider buyers may see is paused before it is archived.
  ADD CONSTRAINT "sliders_archived_check" CHECK (
    "archived_at" IS NULL OR "published_version" IS NULL OR "paused_at" IS NOT NULL),
  ADD CONSTRAINT "sliders_row_version_check" CHECK ("row_version" >= 1);

ALTER TABLE "storefront"."slider_versions"
  ADD CONSTRAINT "slider_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "slider_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "slider_versions_kind_check" CHECK ("kind" IN ('draft', 'published')),
  ADD CONSTRAINT "slider_versions_document_check" CHECK (
    jsonb_typeof("document") = 'object' AND octet_length("document"::text) <= 131072),
  ADD CONSTRAINT "slider_versions_restored_from_check" CHECK (
    "restored_from" IS NULL OR ("restored_from" >= 1 AND "restored_from" < "version"));

ALTER TABLE "storefront"."slider_slide_states"
  ADD CONSTRAINT "slider_slide_states_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_slide_states_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

ALTER TABLE "storefront"."slider_images"
  ADD CONSTRAINT "slider_images_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "slider_images_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$');

-- AddForeignKey: a version belongs to a slider of its Market (sliders are archived, never deleted).
ALTER TABLE "storefront"."slider_versions"
  ADD CONSTRAINT "slider_versions_market_id_slider_id_fkey"
  FOREIGN KEY ("market_id", "slider_id")
  REFERENCES "storefront"."sliders" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: a restore names an earlier version of the same slider.
ALTER TABLE "storefront"."slider_versions"
  ADD CONSTRAINT "slider_versions_market_id_slider_id_restored_from_fkey"
  FOREIGN KEY ("market_id", "slider_id", "restored_from")
  REFERENCES "storefront"."slider_versions" ("market_id", "slider_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: what buyers see is a stored version of this slider.
ALTER TABLE "storefront"."sliders"
  ADD CONSTRAINT "sliders_market_id_id_published_version_fkey"
  FOREIGN KEY ("market_id", "id", "published_version")
  REFERENCES "storefront"."slider_versions" ("market_id", "slider_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: a switch belongs to a slider of its Market. The slide is in the JSON document, so
-- the use case checks it.
ALTER TABLE "storefront"."slider_slide_states"
  ADD CONSTRAINT "slider_slide_states_market_id_slider_id_fkey"
  FOREIGN KEY ("market_id", "slider_id")
  REFERENCES "storefront"."sliders" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "storefront"."slider_images"
  ADD CONSTRAINT "slider_images_market_id_slider_id_version_fkey"
  FOREIGN KEY ("market_id", "slider_id", "version")
  REFERENCES "storefront"."slider_versions" ("market_id", "slider_id", "version")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey: a picture used by any version of a slider cannot be deleted.
ALTER TABLE "storefront"."slider_images"
  ADD CONSTRAINT "slider_images_market_id_image_id_fkey"
  FOREIGN KEY ("market_id", "image_id")
  REFERENCES "storefront"."slide_images" ("market_id", "id")
  ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Grants: a slider is created, renamed, moved to its next version, submitted, paused and archived,
-- never deleted and never moved to another Market; a version and its pictures are inserted and
-- read, never changed; a switch is a row that is there or not.
GRANT SELECT, INSERT ON TABLE "storefront"."sliders" TO "mondapac_app";
GRANT UPDATE ("name", "version", "published_version", "submitted_version", "submitted_at",
    "submitted_by", "paused_at", "archived_at", "updated_at", "updated_by", "row_version")
  ON TABLE "storefront"."sliders" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."slider_versions" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."slider_slide_states" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "storefront"."slider_images" TO "mondapac_app";
