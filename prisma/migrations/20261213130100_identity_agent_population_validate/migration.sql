SET lock_timeout = '5s';
-- Agents hub phase 1, A1: validates the CHECKs 20261213130000 added NOT VALID, in a transaction of
-- its own (docs/design/data/agents.md section 4). VALIDATE CONSTRAINT takes a SHARE UPDATE
-- EXCLUSIVE lock, so sign-ins, sessions and invitations keep writing while the existing rows (none
-- of them `agent`, every invitation with its role) are scanned.
ALTER TABLE "identity"."accounts" VALIDATE CONSTRAINT "accounts_population_check";
ALTER TABLE "identity"."sessions" VALIDATE CONSTRAINT "sessions_population_check";
ALTER TABLE "identity"."sign_in_records" VALIDATE CONSTRAINT "sign_in_records_population_check";
ALTER TABLE "identity"."invitations" VALIDATE CONSTRAINT "invitations_kind_check";
ALTER TABLE "identity"."invitations" VALIDATE CONSTRAINT "invitations_seller_id_check";
ALTER TABLE "identity"."invitations" VALIDATE CONSTRAINT "invitations_role_id_check";
