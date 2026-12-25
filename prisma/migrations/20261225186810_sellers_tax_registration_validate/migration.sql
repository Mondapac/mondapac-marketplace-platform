-- Tax section PR 0.5: validates the CHECKs that 20261225186800 added NOT VALID. Only a light lock.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

ALTER TABLE "sellers"."register_checks" VALIDATE CONSTRAINT "register_checks_register_registered_check";
ALTER TABLE "sellers"."tax_registration_periods" VALIDATE CONSTRAINT "tax_registration_periods_replaced_check";
