-- Reverses 20261225197850_shipping_carrier_booking_delay_proof.
SET lock_timeout = '5s';
ALTER TABLE "shipping"."carrier_bookings"
  DROP CONSTRAINT "carrier_bookings_proof_check",
  DROP CONSTRAINT "carrier_bookings_delay_check",
  DROP COLUMN "proof_temperature_c",
  DROP COLUMN "proof_attempt",
  DROP COLUMN "proof_method",
  DROP COLUMN "delayed_at",
  DROP COLUMN "late_minutes",
  DROP COLUMN "estimated_arrival_at",
  DROP COLUMN "due_at";
