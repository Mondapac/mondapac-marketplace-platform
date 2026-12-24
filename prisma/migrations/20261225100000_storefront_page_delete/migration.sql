-- Delete of a landing page that was never published (john, 24 Dec 2026). Until now a page was only
-- ever archived. The application deletes the page with its draft, preview links and finished
-- schedules, under the page's row lock. The guards below keep, for every role, what must never go:
-- a version buyers could have seen, a system page, and a schedule that waits or is live.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Hand-written. A trigger function, so it gets no grant (platform.md 10.2); each trigger's WHEN says
-- which rows are kept, so a delete of any other row does not call it.
CREATE FUNCTION "storefront"."page_rows_reject_delete"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'storefront.%: this row is kept, DELETE is not allowed (%)', TG_TABLE_NAME, TG_ARGV[0]
    USING ERRCODE = 'restrict_violation';
END; $$;

CREATE TRIGGER "pages_keep_system"
  BEFORE DELETE ON "storefront"."pages"
  FOR EACH ROW WHEN (OLD."kind" <> 'dynamic')
  EXECUTE FUNCTION "storefront"."page_rows_reject_delete"('a system page');

CREATE TRIGGER "page_versions_keep_published"
  BEFORE DELETE ON "storefront"."page_versions"
  FOR EACH ROW WHEN (OLD."published_at" IS NOT NULL)
  EXECUTE FUNCTION "storefront"."page_rows_reject_delete"('a published version');

CREATE TRIGGER "page_schedules_keep_active"
  BEFORE DELETE ON "storefront"."page_schedules"
  FOR EACH ROW WHEN (OLD."state" IN ('scheduled', 'live'))
  EXECUTE FUNCTION "storefront"."page_rows_reject_delete"('an active schedule');

-- Grants. The foreign keys stay RESTRICT: a page goes only after everything that hangs on it.
GRANT DELETE ON TABLE "storefront"."pages" TO "mondapac_app";
GRANT DELETE ON TABLE "storefront"."page_versions" TO "mondapac_app";
GRANT DELETE ON TABLE "storefront"."page_previews" TO "mondapac_app";
GRANT DELETE ON TABLE "storefront"."page_schedules" TO "mondapac_app";
