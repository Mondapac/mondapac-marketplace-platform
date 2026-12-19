-- Admin-managed Service areas, phase 2 (ADR-0060 decision 3; design admin/service-areas-editor v2,
-- owner «ساخت» 18 Dec 2026): an admin switches seller sign-up and delivery of an area on or off.
-- The application role may now update only the two switches and the row's version and who/when
-- columns. `code`, `market_id`, `tenant_id`, names, region and the archive columns stay out of the
-- grant (phase 3 adds what it needs); the guard trigger still refuses a code change or a version
-- that does not grow. No table gains DELETE.
SET lock_timeout = '5s';

GRANT UPDATE ("seller_onboarding_enabled", "delivery_enabled", "version", "updated_at",
  "updated_by_account_id") ON TABLE "platform"."service_areas" TO "mondapac_app";
