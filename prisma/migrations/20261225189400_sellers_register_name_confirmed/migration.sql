-- Seller sign-up PR 2.2 (ADR-0071 decision 3): the Seller Owner confirms the name the register holds.
-- The draft and the submitted revision record that the name came from the register; the latest register
-- answer keeps a keyed hash of a name that was shown and is not confirmed, never the name.
--
-- The two flags have a constant default and the hash is nullable, so no table is rewritten; the CHECKs
-- are added NOT VALID and then validated (data design 9.3).
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."seller_files"
  ADD COLUMN "business_name_from_register" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sellers"."business_file_revisions"
  ADD COLUMN "business_name_from_register" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sellers"."register_checks"
  ADD COLUMN "shown_name_hash" BYTEA;

-- Hand-written: a name from the register exists only beside the number it was asked for.
ALTER TABLE "sellers"."seller_files"
  ADD CONSTRAINT "seller_files_register_name_check" CHECK (
    NOT "business_name_from_register"
    OR ("business_name_ciphertext" IS NOT NULL AND "identifier_index" IS NOT NULL)) NOT VALID;
ALTER TABLE "sellers"."seller_files" VALIDATE CONSTRAINT "seller_files_register_name_check";

ALTER TABLE "sellers"."business_file_revisions"
  ADD CONSTRAINT "business_file_revisions_register_name_check" CHECK (
    NOT "business_name_from_register" OR "identifier_index" IS NOT NULL) NOT VALID;
ALTER TABLE "sellers"."business_file_revisions"
  VALIDATE CONSTRAINT "business_file_revisions_register_name_check";

-- Hand-written: an HMAC-SHA-256 under the seller's key.
ALTER TABLE "sellers"."register_checks"
  ADD CONSTRAINT "register_checks_shown_name_hash_check" CHECK (
    "shown_name_hash" IS NULL
    OR octet_length("shown_name_hash") = 32) NOT VALID;
ALTER TABLE "sellers"."register_checks" VALIDATE CONSTRAINT "register_checks_shown_name_hash_check";

-- Hand-written: the register's agreement asks us to delete every copy of what it withdraws, also in a
-- submitted revision, whose content is otherwise immutable. The application may write these three
-- columns, and the trigger lets one change through: the content of a decided or withdrawn revision
-- that holds a name from the register is replaced once, and the mark ends with it. Every role.
CREATE FUNCTION "sellers"."business_file_revisions_guard_content"() RETURNS trigger LANGUAGE plpgsql
  SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT OLD."business_name_from_register" OR NEW."business_name_from_register"
     OR NEW."status" = 'pending'
     OR NEW."content_ciphertext" = OLD."content_ciphertext"
     OR NEW."content_hash" = OLD."content_hash" THEN
    RAISE EXCEPTION 'sellers.business_file_revisions: the content of a revision does not change'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END; $$;
CREATE TRIGGER "business_file_revisions_content_immutable"
  BEFORE UPDATE ON "sellers"."business_file_revisions"
  FOR EACH ROW WHEN (
    OLD."content_ciphertext" IS DISTINCT FROM NEW."content_ciphertext"
    OR OLD."content_hash" IS DISTINCT FROM NEW."content_hash"
    OR OLD."business_name_from_register" IS DISTINCT FROM NEW."business_name_from_register")
  EXECUTE FUNCTION "sellers"."business_file_revisions_guard_content"();
GRANT UPDATE ("content_ciphertext", "content_hash", "business_name_from_register")
  ON "sellers"."business_file_revisions" TO "mondapac_app";
