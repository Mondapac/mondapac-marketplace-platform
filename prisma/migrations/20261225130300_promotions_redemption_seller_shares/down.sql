-- Never run this against production after launch: which seller's part a discount lowered is kept
-- nowhere else. Reverses 20261225130300_promotions_redemption_seller_shares.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT ON TABLE "promotions"."redemption_seller_shares" FROM "mondapac_app";
DROP TABLE "promotions"."redemption_seller_shares";
