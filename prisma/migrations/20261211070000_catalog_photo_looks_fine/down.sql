SET lock_timeout = '5s';
-- Reverses 20261211070000_catalog_photo_looks_fine. The admins' «Looks fine» marks are lost: those
-- photos count in «Photo needs attention» again (the audit log keeps who marked them).

DROP TABLE "catalog"."product_image_looks_fine";
