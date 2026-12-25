-- Reverses 20261225186750_guest_sign_up_measurement: the grants first, then the tables. The numbers
-- of the sign-up test and the source rows not yet rolled up are lost; nothing else depends on them.
SET lock_timeout = '5s';

REVOKE SELECT, INSERT, DELETE ON TABLE "reporting"."guest_sign_up_days" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("source", "arm", "created_day"), DELETE ON TABLE "identity"."sign_up_sources" FROM "mondapac_app";
REVOKE SELECT, INSERT, UPDATE ("reached", "shown", "closed", "code_requested", "code_confirmed", "account_created", "updated_at"), DELETE ON TABLE "engagement"."sign_up_counts" FROM "mondapac_app";

DROP TABLE "reporting"."guest_sign_up_days";
DROP TABLE "identity"."sign_up_sources";
DROP TABLE "engagement"."sign_up_counts";
