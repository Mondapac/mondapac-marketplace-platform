-- Reverses 20261225174000_marketing_seller_referrals. The terms, links and referrals are lost; who
-- brought a shop stays in "marketing"."seller_sources". Switch `marketing.sellerReferral` off first.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

REVOKE ALL ON TABLE "marketing"."seller_referrals" FROM "mondapac_app";
REVOKE ALL ON TABLE "marketing"."seller_referral_links" FROM "mondapac_app";
REVOKE ALL ON TABLE "marketing"."seller_referral_terms" FROM "mondapac_app";
DROP TABLE "marketing"."seller_referrals";
DROP TABLE "marketing"."seller_referral_links";
DROP TABLE "marketing"."seller_referral_terms";
