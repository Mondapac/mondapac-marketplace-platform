-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Mondapac Drive tells two more things about a delivery: that it will be late, with the new time
-- (`delivery.delayed`), and how it was handed over (`data.proof` of DELIVERED). The instant of a proof
-- keeps its column, pod_recorded_at. No PIN, photo or name is kept. Every column is empty on the
-- rows that exist, so the CHECKs hold at once; the table is small while every courier is off.
ALTER TABLE "shipping"."carrier_bookings"
  ADD COLUMN "due_at" TIMESTAMPTZ(6),
  ADD COLUMN "estimated_arrival_at" TIMESTAMPTZ(6),
  ADD COLUMN "late_minutes" INTEGER,
  ADD COLUMN "delayed_at" TIMESTAMPTZ(6),
  ADD COLUMN "proof_method" TEXT,
  ADD COLUMN "proof_attempt" INTEGER,
  ADD COLUMN "proof_temperature_c" DECIMAL(4,1),
  ADD CONSTRAINT "carrier_bookings_delay_check" CHECK (
    num_nonnulls("due_at", "estimated_arrival_at", "late_minutes", "delayed_at") IN (0, 4)
    AND ("late_minutes" IS NULL OR "late_minutes" BETWEEN 0 AND 100000)
  ),
  ADD CONSTRAINT "carrier_bookings_proof_check" CHECK (
    ("proof_attempt" IS NULL AND "proof_method" IS NULL AND "proof_temperature_c" IS NULL)
    OR (
      "proof_attempt" IS NOT NULL AND "proof_attempt" BETWEEN 1 AND 1000
      AND "progress" = 'delivered'
      AND ("proof_method" IS NULL OR "proof_method" IN ('pin', 'photo'))
      AND ("proof_temperature_c" IS NULL OR "proof_temperature_c" BETWEEN -100 AND 100)
    )
  );

GRANT UPDATE (
  "due_at", "estimated_arrival_at", "late_minutes", "delayed_at",
  "proof_method", "proof_attempt", "proof_temperature_c"
) ON TABLE "shipping"."carrier_bookings" TO "mondapac_app";
