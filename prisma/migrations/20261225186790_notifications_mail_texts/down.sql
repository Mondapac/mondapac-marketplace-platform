-- Reverses 20261225186790_notifications_mail_texts.
SET lock_timeout = '5s';

BEGIN;
LOCK TABLE "notifications"."mail_texts", "notifications"."mail_text_revisions",
  "notifications"."outbox" IN ACCESS EXCLUSIVE MODE;

-- Refuses while an edited text or an event exists: they are stored nowhere else.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "notifications"."mail_texts")
    OR EXISTS (SELECT 1 FROM "notifications"."outbox") THEN
    RAISE EXCEPTION 'notifications holds edited email texts or events: cannot go down';
  END IF;
END $$;

REVOKE SELECT, INSERT, UPDATE ("published_at") ON TABLE "notifications"."outbox" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "notifications"."mail_text_revisions" FROM "mondapac_app";
REVOKE UPDATE ("version", "published_parts", "published_base_fingerprint", "revision", "draft_parts",
  "draft_base_fingerprint", "changed_at", "changed_by_account_id")
  ON TABLE "notifications"."mail_texts" FROM "mondapac_app";
REVOKE SELECT, INSERT ON TABLE "notifications"."mail_texts" FROM "mondapac_app";

DROP TABLE "notifications"."mail_text_revisions";
DROP TABLE "notifications"."mail_texts";
DROP TABLE "notifications"."outbox";
DROP FUNCTION "notifications"."reject_mutation"();
COMMIT;
