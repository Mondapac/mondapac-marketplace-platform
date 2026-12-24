-- Popup settings of a Market (popup upgrade PR 2.4): the switch that shows popups on the buyer
-- site, the rest after a buyer closes any popup, and whether popups wait while the cart has items.
-- Insert-only: every change appends the next version; the primary key refuses two admins writing
-- from the same version. The newest row is in force (none: the defaults of the code).
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "storefront"."popup_settings_versions" (
    "market_id" VARCHAR(8) NOT NULL,
    "version" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "rest_days" SMALLINT NOT NULL,
    "hold_with_cart" BOOLEAN NOT NULL,
    "changed_at" TIMESTAMPTZ(6) NOT NULL,
    "changed_by" UUID NOT NULL,

    CONSTRAINT "popup_settings_versions_pkey" PRIMARY KEY ("market_id","version")
);

-- Hand-written checks: closed lists and bounds.
ALTER TABLE "storefront"."popup_settings_versions"
  ADD CONSTRAINT "popup_settings_versions_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "popup_settings_versions_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "popup_settings_versions_version_check" CHECK ("version" >= 1),
  ADD CONSTRAINT "popup_settings_versions_rest_days_check" CHECK ("rest_days" BETWEEN 0 AND 30);

-- Grants: inserted and read, never updated or deleted by the application.
GRANT SELECT, INSERT ON TABLE "storefront"."popup_settings_versions" TO "mondapac_app";
