SET lock_timeout = '5s';

-- Reverses 20261222080100_storefront_showcase_recurrence. Recurring showcases become shown all
-- through their window.
REVOKE UPDATE ("recurrence") ON TABLE "storefront"."showcases" FROM "mondapac_app";
ALTER TABLE "storefront"."showcases"
  DROP CONSTRAINT "showcases_recurrence_keys_check",
  DROP CONSTRAINT "showcases_recurrence_check",
  DROP COLUMN "recurrence";
