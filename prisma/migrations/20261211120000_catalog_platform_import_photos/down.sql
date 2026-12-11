SET lock_timeout = '5s';
-- Reverses 20261211120000_catalog_platform_import_photos. The staged pictures are files in object
-- storage under catalog/import-photos/; run the purge (catalog.purge-platform-imports) first in an
-- environment that has uploads, or they stay until the storage's own sweep.
REVOKE SELECT, INSERT, DELETE ON TABLE "catalog"."platform_import_photos" FROM "mondapac_app";
DROP TABLE "catalog"."platform_import_photos";
