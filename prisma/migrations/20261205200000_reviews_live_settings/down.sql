-- Reverses 20261205200000_reviews_live_settings: the old switch table comes back as the reviews
-- core migration made it, and a Market whose `reviews-status` is `on` gets `active` again (any other
-- status is `off`: the old switch knows only the two). The settings rows stay: no setting is ever
-- deleted (ADR-0026 decision 4), and the old code reads no `reviews-*` code.
SET lock_timeout = '5s';

CREATE TABLE "reviews"."market_settings" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_by_account_id" UUID NOT NULL,

    CONSTRAINT "market_settings_pkey" PRIMARY KEY ("market_id")
);

ALTER TABLE "reviews"."market_settings"
  ADD CONSTRAINT "market_settings_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "market_settings_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "market_settings_status_check" CHECK ("status" IN ('off', 'active'));

CREATE TRIGGER "market_settings_no_delete" BEFORE DELETE ON "reviews"."market_settings"
  FOR EACH ROW EXECUTE FUNCTION "reviews"."reject_mutation"();
CREATE TRIGGER "market_settings_no_truncate" BEFORE TRUNCATE ON "reviews"."market_settings"
  FOR EACH STATEMENT EXECUTE FUNCTION "reviews"."reject_mutation"();

GRANT SELECT, INSERT, UPDATE ("status", "updated_at", "updated_by_account_id") ON TABLE "reviews"."market_settings" TO "mondapac_app";

INSERT INTO "reviews"."market_settings"
  ("market_id", "tenant_id", "status", "updated_at", "updated_by_account_id")
SELECT "market_id", "tenant_id", CASE WHEN "value" = 'on' THEN 'active' ELSE 'off' END,
       "updated_at", "updated_by_account_id"
  FROM "settings"."market_settings"
 WHERE "code" = 'reviews-status';
