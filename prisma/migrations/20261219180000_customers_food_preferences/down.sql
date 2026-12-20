-- Reverses 20261219180000_customers_food_preferences: the grants first, then the table. Every
-- buyer's food preferences are lost with it (as they are on consent withdrawal).
REVOKE SELECT, INSERT, UPDATE ("content_ciphertext", "consent_version", "consent_source", "consented_at", "updated_at"), DELETE ON TABLE "customers"."food_preferences" FROM "mondapac_app";

DROP TABLE "customers"."food_preferences";
