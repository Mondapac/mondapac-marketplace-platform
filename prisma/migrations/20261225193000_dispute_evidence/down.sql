-- Reverses 20261225193000_dispute_evidence. Refused once anything was recorded: notes, sellers' answers,
-- reminders and the record of the emails sent to buyers are evidence, and nothing could bring them back.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;
LOCK TABLE "commission_payouts"."dispute_owners", "commission_payouts"."dispute_notes",
  "commission_payouts"."dispute_reminders", "notifications"."buyer_order_mails" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "commission_payouts"."dispute_owners")
     OR EXISTS (SELECT 1 FROM "commission_payouts"."dispute_notes")
     OR EXISTS (SELECT 1 FROM "commission_payouts"."dispute_reminders")
     OR EXISTS (SELECT 1 FROM "notifications"."buyer_order_mails") THEN
    RAISE EXCEPTION 'evidence of disputes was recorded: cannot go down';
  END IF;
END $$;

DROP TABLE "notifications"."buyer_order_mails";
DROP TABLE "commission_payouts"."dispute_reminders";
DROP TABLE "commission_payouts"."dispute_notes";
DROP TABLE "commission_payouts"."dispute_owners";

COMMIT;
