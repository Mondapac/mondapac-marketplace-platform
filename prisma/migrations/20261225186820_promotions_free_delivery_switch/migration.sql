SET lock_timeout = '5s';
-- Promotions: the free-delivery switch of a Market (off until an admin turns it on), the
-- admin-edited default amount of its zones, and the version of its free-delivery settings. The
-- table holds one row per Market; the new columns have constant defaults, so nothing is rewritten.

-- AlterTable
ALTER TABLE "promotions"."free_shipping_modes" ADD COLUMN     "default_threshold_minor" BIGINT,
ADD COLUMN     "enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 0;

-- Hand-written checks. Free delivery that is on always has its amount stored, so an edit of the
-- Market file can never lower an amount that is live.
ALTER TABLE "promotions"."free_shipping_modes"
  ADD CONSTRAINT "free_shipping_modes_threshold_check" CHECK ("default_threshold_minor" >= 1),
  ADD CONSTRAINT "free_shipping_modes_enabled_check" CHECK (NOT "enabled" OR "default_threshold_minor" IS NOT NULL),
  ADD CONSTRAINT "free_shipping_modes_version_check" CHECK ("version" >= 0);

GRANT UPDATE ("enabled", "default_threshold_minor", "version") ON TABLE "promotions"."free_shipping_modes" TO "mondapac_app";
