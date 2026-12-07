-- Reviews v2 phase 7: a shop's saved reply texts. A shop writes a few ready answers once and picks
-- one when it replies to a review; the text is only a starting point (the reply use case checks it
-- again). Plain text with the reply table's own length limit. A shop reads and changes its own
-- texts only; the application keeps at most 20 a shop.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

CREATE TABLE "reviews"."reply_templates" (
  "id" UUID NOT NULL,
  "market_id" VARCHAR(8) NOT NULL,
  "tenant_id" TEXT NOT NULL,
  "seller_id" UUID NOT NULL,
  "name" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL,
  "updated_at" TIMESTAMPTZ(6) NOT NULL,
  CONSTRAINT "reply_templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "reply_templates_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  CONSTRAINT "reply_templates_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  CONSTRAINT "reply_templates_name_check" CHECK (char_length("name") BETWEEN 1 AND 60),
  CONSTRAINT "reply_templates_body_check" CHECK (char_length("body") BETWEEN 1 AND 2000)
);

-- A shop's texts, oldest first.
CREATE INDEX "reply_templates_market_id_seller_id_created_at_idx"
  ON "reviews"."reply_templates" ("market_id", "seller_id", "created_at");

GRANT SELECT, INSERT, DELETE ON TABLE "reviews"."reply_templates" TO "mondapac_app";
GRANT UPDATE ("name", "body", "updated_at") ON TABLE "reviews"."reply_templates" TO "mondapac_app";
