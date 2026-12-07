-- Footer pages phase 0, PR 2 (7 Dec 2026): a legal page (terms, privacy, seller terms) is
-- published only by an admin who did not change its draft. A version remembers every admin who
-- changed it while it was a draft, each once.
SET lock_timeout = '5s';

ALTER TABLE "storefront"."page_versions"
  ADD COLUMN "edited_by" UUID[] NOT NULL DEFAULT '{}';

-- A draft saved before this column knows only its creator and its last editor.
UPDATE "storefront"."page_versions"
   SET "edited_by" = CASE
         WHEN "created_by" = "updated_by" THEN ARRAY["created_by"]
         ELSE ARRAY["created_by", "updated_by"]
       END
 WHERE "state" = 'draft';

-- No NULL entry, and a bounded list (every editor is listed once).
ALTER TABLE "storefront"."page_versions"
  ADD CONSTRAINT "page_versions_edited_by_check"
  CHECK (array_position("edited_by", NULL) IS NULL AND cardinality("edited_by") <= 200);

GRANT UPDATE ("edited_by") ON TABLE "storefront"."page_versions" TO "mondapac_app";
