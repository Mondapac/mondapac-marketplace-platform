-- Seller sign-up PR 0.2: the seller's own choice of business activities is a mandatory part of the
-- draft. `draft_complete` is recomputed on every save; this recomputes it for the drafts nobody has
-- saved since. Data only, no schema change.
--
-- Only files without an approved revision (their draft is still open) that read complete and have no
-- choice. The version stays: nothing the seller or an admin edits has changed, so a save under way
-- does not fail for it; if it writes the old value back, the seller's next save corrects it. The flag
-- only feeds the admin's "Incomplete" tab and the panel's Submit link; the submission itself judges
-- the parts. An application submitted before stays pending and can be approved.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

UPDATE "sellers"."seller_files" f
   SET "draft_complete" = false
 WHERE f."draft_complete"
   AND f."approved_revision_id" IS NULL
   AND NOT EXISTS (
         SELECT 1 FROM "sellers"."seller_activity_requests" r
          WHERE r."market_id" = f."market_id" AND r."seller_id" = f."seller_id"
       );
