-- Reverses 20261225193000_dispute_evidence. Every owner, note, seller answer and reminder of a dispute,
-- and the record of the emails sent to buyers, are lost.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

BEGIN;

DROP TABLE "notifications"."buyer_order_mails";
DROP TABLE "commission_payouts"."dispute_reminders";
DROP TABLE "commission_payouts"."dispute_notes";
DROP TABLE "commission_payouts"."dispute_owners";

COMMIT;
