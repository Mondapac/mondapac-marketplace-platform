-- Reverses 20261225192900_notifications_mail_blocks. The blocks are lost: an address that bounced gets
-- mail again until it bounces once more, and whoever marked us as spam gets marketing again: stop
-- marketing first. Switch email through Amazon SES off first.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

DROP TABLE "notifications"."mail_blocks";
