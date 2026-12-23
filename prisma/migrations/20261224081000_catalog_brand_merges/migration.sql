-- Brands upgrade PR 2.1 (design admin/brands-upgrade v3 section 6 and 10, owner «ساخت» 23 Dec
-- 2026): merge records and Undo.
--  1. `brand_merges`: one merge of a source brand into a target, with what it changed on the shared
--     brands (prior status, the source's spellings, the name spelling made on the target, the
--     Duplicates rows it resolved), so Undo can put it back within 30 days. At most one open merge
--     per source.
--  2. `brand_merge_runs`: one Market's part of a merge (counts, the held seller notice, its Undo).
--  3. `brand_merge_moves`: the products a run moved, with the brand text key they had then. Rows
--     are deleted 30 days after the merge by the catalog job `catalog.purge-brand-merge-moves`.
-- New tables only: nothing to backfill (merges made before today have no record and no Undo).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateTable
CREATE TABLE "catalog"."brand_merges" (
    "id" UUID NOT NULL,
    "source_brand_id" UUID NOT NULL,
    "target_brand_id" UUID NOT NULL,
    "source_prior_status" TEXT NOT NULL,
    "proposal" BOOLEAN NOT NULL,
    "source_aliases" TEXT[],
    "name_alias" TEXT,
    "resolved_candidates" UUID[],
    "merged_by" UUID NOT NULL,
    "merged_at" TIMESTAMPTZ(6) NOT NULL,
    "open_runs" INTEGER NOT NULL,
    "undone_at" TIMESTAMPTZ(6),
    "undone_by" UUID,
    "version" INTEGER NOT NULL,

    CONSTRAINT "brand_merges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."brand_merge_runs" (
    "id" UUID NOT NULL,
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "merge_id" UUID NOT NULL,
    "merged_by" UUID NOT NULL,
    "merged_at" TIMESTAMPTZ(6) NOT NULL,
    "undo_until" TIMESTAMPTZ(6) NOT NULL,
    "products_moved" INTEGER NOT NULL,
    "products_linked" INTEGER NOT NULL,
    "notice_state" TEXT NOT NULL,
    "notice_due_at" TIMESTAMPTZ(6),
    "undone_at" TIMESTAMPTZ(6),
    "undone_by" UUID,
    "products_back" INTEGER,
    "products_kept" INTEGER,
    "version" INTEGER NOT NULL,

    CONSTRAINT "brand_merge_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."brand_merge_moves" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "run_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "brand_text_key" TEXT,
    "linked" BOOLEAN NOT NULL,

    CONSTRAINT "brand_merge_moves_pkey" PRIMARY KEY ("market_id","run_id","product_id")
);

-- CreateIndex
CREATE INDEX "brand_merges_source_brand_id_merged_at_idx" ON "catalog"."brand_merges"("source_brand_id", "merged_at");

-- CreateIndex
CREATE INDEX "brand_merges_target_brand_id_merged_at_idx" ON "catalog"."brand_merges"("target_brand_id", "merged_at");

-- CreateIndex
CREATE UNIQUE INDEX "brand_merge_runs_market_id_merge_id_key" ON "catalog"."brand_merge_runs"("market_id", "merge_id");

-- CreateIndex
CREATE INDEX "brand_merge_runs_market_id_undo_until_idx" ON "catalog"."brand_merge_runs"("market_id", "undo_until");

-- CreateIndex
CREATE UNIQUE INDEX "brand_merge_runs_market_id_id_key" ON "catalog"."brand_merge_runs"("market_id", "id");

-- AddForeignKey
ALTER TABLE "catalog"."brand_merges" ADD CONSTRAINT "brand_merges_source_brand_id_fkey" FOREIGN KEY ("source_brand_id") REFERENCES "catalog"."brands"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."brand_merges" ADD CONSTRAINT "brand_merges_target_brand_id_fkey" FOREIGN KEY ("target_brand_id") REFERENCES "catalog"."brands"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "catalog"."brand_merge_moves" ADD CONSTRAINT "brand_merge_moves_market_id_run_id_fkey" FOREIGN KEY ("market_id", "run_id") REFERENCES "catalog"."brand_merge_runs"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written. One open merge per source: a second merge of the same source is a repeat in
-- another Market (it adds a run) or waits for the Undo.
CREATE UNIQUE INDEX "brand_merges_open_source_key" ON "catalog"."brand_merges"("source_brand_id")
  WHERE "undone_at" IS NULL;
-- The notice job reads a Market's held notices that are due.
CREATE INDEX "brand_merge_runs_pending_notice_idx" ON "catalog"."brand_merge_runs"("market_id", "notice_due_at")
  WHERE "notice_state" = 'pending';

ALTER TABLE "catalog"."brand_merges"
  ADD CONSTRAINT "brand_merges_not_itself_check" CHECK ("source_brand_id" <> "target_brand_id"),
  ADD CONSTRAINT "brand_merges_source_prior_status_check" CHECK ("source_prior_status" IN ('draft', 'active')),
  ADD CONSTRAINT "brand_merges_arrays_check" CHECK (
    "source_aliases" IS NOT NULL AND "resolved_candidates" IS NOT NULL
    AND array_position("source_aliases", NULL) IS NULL
    AND array_position("resolved_candidates", NULL) IS NULL),
  ADD CONSTRAINT "brand_merges_name_alias_check" CHECK (
    "name_alias" IS NULL OR length("name_alias") BETWEEN 1 AND 120),
  ADD CONSTRAINT "brand_merges_open_runs_check" CHECK ("open_runs" >= 0),
  ADD CONSTRAINT "brand_merges_undone_check" CHECK (
    ("undone_at" IS NULL) = ("undone_by" IS NULL)
    AND ("undone_at" IS NULL OR ("open_runs" = 0 AND "undone_at" >= "merged_at"))),
  ADD CONSTRAINT "brand_merges_version_check" CHECK ("version" >= 1);

ALTER TABLE "catalog"."brand_merge_runs"
  ADD CONSTRAINT "brand_merge_runs_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "brand_merge_runs_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "brand_merge_runs_undo_until_check" CHECK ("undo_until" > "merged_at"),
  ADD CONSTRAINT "brand_merge_runs_counts_check" CHECK (
    "products_moved" >= 0 AND "products_linked" >= 0
    AND ("products_back" IS NULL OR "products_back" >= 0)
    AND ("products_kept" IS NULL OR "products_kept" >= 0)),
  ADD CONSTRAINT "brand_merge_runs_notice_check" CHECK (
    "notice_state" IN ('none', 'pending', 'sent', 'cancelled')
    AND ("notice_state" = 'none') = ("notice_due_at" IS NULL)),
  ADD CONSTRAINT "brand_merge_runs_undone_check" CHECK (
    ("undone_at" IS NULL) = ("undone_by" IS NULL)
    AND ("undone_at" IS NULL) = ("products_back" IS NULL)
    AND ("undone_at" IS NULL) = ("products_kept" IS NULL)
    AND ("undone_at" IS NULL OR "undone_at" BETWEEN "merged_at" AND "undo_until")),
  ADD CONSTRAINT "brand_merge_runs_version_check" CHECK ("version" >= 1);

ALTER TABLE "catalog"."brand_merge_moves"
  ADD CONSTRAINT "brand_merge_moves_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "brand_merge_moves_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "brand_merge_moves_brand_text_key_check" CHECK (
    "brand_text_key" IS NULL OR length("brand_text_key") BETWEEN 1 AND 480);

-- A merge record is never deleted (the brand page's history); a run only gets its notice and Undo
-- outcome; moves are written once and purged after 30 days.
GRANT SELECT, INSERT ON TABLE "catalog"."brand_merges" TO "mondapac_app";
GRANT UPDATE ("open_runs", "undone_at", "undone_by", "version") ON TABLE "catalog"."brand_merges" TO "mondapac_app";
GRANT SELECT, INSERT ON TABLE "catalog"."brand_merge_runs" TO "mondapac_app";
GRANT UPDATE ("notice_state", "undone_at", "undone_by", "products_back", "products_kept", "products_moved", "products_linked", "version")
  ON TABLE "catalog"."brand_merge_runs" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "catalog"."brand_merge_moves" TO "mondapac_app";
