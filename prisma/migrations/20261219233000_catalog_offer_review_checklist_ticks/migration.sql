-- Business activities v2, phase 5: the review checklist items an admin ticked when approving a
-- seller's first Offer (ADR-0040 decision 4). One row per ticked item; insert-only. The item's text
-- at the time is in the activity's revisions (catalog.business_activity_revisions).

-- The foreign key takes a lock on catalog.offers: give up rather than queue behind a long writer.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "catalog"."offer_review_checklist_ticks" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "offer_id" UUID NOT NULL,
    "seller_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "activity_id" UUID NOT NULL,
    "ticked_by_account_id" UUID NOT NULL,
    "ticked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "offer_review_checklist_ticks_pkey" PRIMARY KEY ("market_id", "offer_id", "item_id")
);

-- AddForeignKey
ALTER TABLE "catalog"."offer_review_checklist_ticks" ADD CONSTRAINT "offer_review_checklist_ticks_market_id_offer_id_seller_id_fkey" FOREIGN KEY ("market_id", "offer_id", "seller_id") REFERENCES "catalog"."offers"("market_id", "id", "seller_id") ON DELETE RESTRICT ON UPDATE RESTRICT;

GRANT SELECT, INSERT ON TABLE "catalog"."offer_review_checklist_ticks" TO "mondapac_app";
