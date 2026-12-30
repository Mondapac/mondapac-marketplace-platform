-- Reverses 20261225195100_languages_fixed_text_flags. The flags are lost; no name changes. A rollback of
-- the release alone needs no down.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "languages"."fixed_text_flags";
