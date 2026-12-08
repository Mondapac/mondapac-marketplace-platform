-- Reverses 20261208090000_assistant_change_sets. Change sets live 30 minutes and save nothing, so
-- dropping them loses only open suggestions.
SET lock_timeout = '5s';

DROP TABLE "assistant"."change_set_rows";
DROP TABLE "assistant"."change_sets";
