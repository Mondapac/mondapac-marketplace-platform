-- Reviews v2 phase 0 (settings proposal of 5 Dec 2026): the reviews switch moves from its own
-- table (`reviews.market_settings`, off|active) to the live settings store (ADR-0026) as the
-- setting `reviews-status` (off|internal|read-only|on). A Market whose switch is `active` gets the
-- row `on` at version 1 with its history row (who and when the switch was last moved); `off` and no
-- row are the setting's default, so they need no row. Then the old table goes. The audit rows of
-- the old switch (`reviews.market-status.changed`) stay in the audit log.
SET lock_timeout = '5s';

INSERT INTO "settings"."market_settings"
  ("market_id", "tenant_id", "code", "value", "version", "updated_at", "updated_by_account_id")
SELECT "market_id", "tenant_id", 'reviews-status', 'on', 1, "updated_at", "updated_by_account_id"
  FROM "reviews"."market_settings"
 WHERE "status" = 'active'
ON CONFLICT ("market_id", "code") DO NOTHING;

INSERT INTO "settings"."market_setting_history"
  ("market_id", "tenant_id", "code", "version", "previous_value", "value", "changed_at",
   "changed_by_account_id", "note")
SELECT "market_id", "tenant_id", 'reviews-status', 1, NULL, 'on', "updated_at",
       "updated_by_account_id", 'Moved from the reviews switch (reviews v2 phase 0)'
  FROM "reviews"."market_settings"
 WHERE "status" = 'active'
ON CONFLICT ("market_id", "code", "version") DO NOTHING;

-- The table's triggers and grants go with it.
DROP TABLE "reviews"."market_settings";
