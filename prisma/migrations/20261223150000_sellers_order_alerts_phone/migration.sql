-- The shop's own switch for phone notifications (Web Push, panel sound phase 2). On unless the shop
-- turned it off, as for a shop without a row; it counts only while the platform's setting
-- `order-alerts-phone-notifications` is on (off at launch). A constant default: no table rewrite, and
-- an API version that does not name the column yet still inserts.
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- AlterTable
ALTER TABLE "sellers"."seller_order_alerts" ADD COLUMN "phone_notifications" BOOLEAN NOT NULL DEFAULT true;

-- Grants (least privilege): a save updates the choice.
GRANT UPDATE ("phone_notifications") ON TABLE "sellers"."seller_order_alerts" TO "mondapac_app";
