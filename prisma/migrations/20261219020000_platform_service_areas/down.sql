-- Reverses 20261219020000_platform_service_areas.
-- Development and CI only: the stored areas and their history are lost; the next seed fills the
-- store again from config/service-areas/.
DROP TABLE "platform"."service_area_history";
DROP TABLE "platform"."service_area_outlines";
DROP TABLE "platform"."service_area_postcodes";
DROP TABLE "platform"."service_areas";
DROP FUNCTION "platform"."service_areas_guard_update"();
DROP FUNCTION "platform"."service_areas_reject_mutation"();
