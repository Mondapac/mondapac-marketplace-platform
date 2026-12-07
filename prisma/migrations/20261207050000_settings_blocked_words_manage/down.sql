-- Reverses 20261207050000_settings_blocked_words_manage: the page's two column grants.
SET lock_timeout = '5s';

REVOKE UPDATE ("category_id") ON TABLE "settings"."blocked_words" FROM "mondapac_app";
REVOKE UPDATE ("names", "catalogue_action", "reviews_action", "assistant_action", "version",
               "updated_at", "archived_at", "archived_by_account_id")
  ON TABLE "settings"."blocked_word_categories" FROM "mondapac_app";
