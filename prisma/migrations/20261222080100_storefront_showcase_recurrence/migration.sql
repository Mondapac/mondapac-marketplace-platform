-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Showcases phase 5: a weekly recurring schedule in the Market's time zone inside the window.
-- {preset, days, from, to}: preset custom | weekend | ramadan | eid (a label of the admin's own
-- choice), days ISO weekdays 1 to 7, from 00:00 to 23:59, to 00:01 to 24:00 (earlier than from:
-- past midnight). The application checks the rest; a recurring showcase always has an end date.
ALTER TABLE "storefront"."showcases" ADD COLUMN "recurrence" JSONB;

ALTER TABLE "storefront"."showcases"
  ADD CONSTRAINT "showcases_recurrence_check" CHECK (
    "recurrence" IS NULL OR (
      jsonb_typeof("recurrence") = 'object'
      AND octet_length("recurrence"::text) <= 256
      AND "recurrence" ->> 'preset' IN ('custom', 'weekend', 'ramadan', 'eid')
      AND jsonb_typeof("recurrence" -> 'days') = 'array'
      AND jsonb_array_length("recurrence" -> 'days') BETWEEN 1 AND 7
      AND ("recurrence" ->> 'from') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      AND ("recurrence" ->> 'to') ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'
      AND ("recurrence" ->> 'to') <> '00:00'
      AND ("recurrence" ->> 'to') <> ("recurrence" ->> 'from')
      -- Every day a whole number 1 to 7 (repeats are folded on read).
      AND NOT jsonb_path_exists(
        "recurrence",
        '$.days[*] ? (@.type() != "number" || @ < 1 || @ > 7 || @ != @.floor())')
      AND "ends_at" IS NOT NULL)),
  ADD CONSTRAINT "showcases_recurrence_keys_check" CHECK (
    "recurrence" IS NULL OR "recurrence" - 'preset' - 'days' - 'from' - 'to' = '{}'::jsonb);

-- The app role may set it with the window (column grant, like starts_at and ends_at).
GRANT UPDATE ("recurrence") ON TABLE "storefront"."showcases" TO "mondapac_app";
