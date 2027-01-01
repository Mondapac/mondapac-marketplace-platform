-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- When the last status of a booking happened at its fleet, from a fleet that says so (Mondapac Drive's
-- `occurredAt`). Webhooks arrive in no order, and a failed delivery can go on with a second attempt, so
-- an older status must be told from a newer one by the fleet's own clock.
ALTER TABLE "shipping"."carrier_bookings" ADD COLUMN "carrier_status_at" TIMESTAMPTZ(6);

GRANT UPDATE ("carrier_status_at") ON TABLE "shipping"."carrier_bookings" TO "mondapac_app";
