-- Unified blocked words phase 3 (admin page Settings > Content > Blocked words): the page moves a
-- live word to another category and changes a category (names, actions, archived on or off). Both
-- are column grants; nothing else changes. The removed-word guard still refuses any update of a
-- removed row, and a category is still never deleted (trigger).
SET lock_timeout = '5s';

GRANT UPDATE ("category_id") ON TABLE "settings"."blocked_words" TO "mondapac_app";
GRANT UPDATE ("names", "catalogue_action", "reviews_action", "assistant_action", "version",
              "updated_at", "archived_at", "archived_by_account_id")
  ON TABLE "settings"."blocked_word_categories" TO "mondapac_app";
