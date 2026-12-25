-- Validates the wider throttle CHECK of 20261225170100 under a lock that lets reads and writes go on.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "identity"."sign_in_throttles" VALIDATE CONSTRAINT "sign_in_throttles_kind_check";
