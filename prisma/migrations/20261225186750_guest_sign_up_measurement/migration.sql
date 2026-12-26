-- Guest sign-up PR 1.2: how far browsers go with the sign-up popup (engagement), where an account
-- was created for at most 34 days (identity), and the totals that stay (reporting).
-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "engagement"."sign_up_counts" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "arm" VARCHAR(1) NOT NULL,
    "device" VARCHAR(8) NOT NULL,
    "reached" INTEGER NOT NULL DEFAULT 0,
    "shown" INTEGER NOT NULL DEFAULT 0,
    "closed" INTEGER NOT NULL DEFAULT 0,
    "code_requested" INTEGER NOT NULL DEFAULT 0,
    "code_confirmed" INTEGER NOT NULL DEFAULT 0,
    "account_created" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "sign_up_counts_pkey" PRIMARY KEY ("market_id","day","arm","device")
);

-- CreateTable
CREATE TABLE "identity"."sign_up_sources" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "arm" VARCHAR(1),
    "created_day" DATE NOT NULL,

    CONSTRAINT "sign_up_sources_pkey" PRIMARY KEY ("market_id","account_id")
);

-- CreateTable
CREATE TABLE "reporting"."guest_sign_up_days" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "created_day" DATE NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "arm" VARCHAR(4) NOT NULL,
    "signed_up" INTEGER NOT NULL,
    "ordered" INTEGER NOT NULL,
    "recorded_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "guest_sign_up_days_pkey" PRIMARY KEY ("market_id","created_day","source","arm")
);

-- CreateIndex
CREATE INDEX "sign_up_sources_market_id_created_day_account_id_idx" ON "identity"."sign_up_sources"("market_id", "created_day", "account_id");

-- AddForeignKey
ALTER TABLE "identity"."sign_up_sources" ADD CONSTRAINT "sign_up_sources_market_id_account_id_fkey" FOREIGN KEY ("market_id", "account_id") REFERENCES "identity"."accounts"("market_id", "id") ON DELETE CASCADE ON UPDATE RESTRICT;

-- Hand-written: scope, the closed lists and non-negative counts. No CHECK compares two counters of
-- sign_up_counts: a step can fall on the next UTC day, and a report can be lost. Its primary key
-- starts with (market_id, day), which serves the read of a range of days and the purge.
ALTER TABLE "engagement"."sign_up_counts"
  ADD CONSTRAINT "sign_up_counts_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sign_up_counts_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sign_up_counts_arm_check" CHECK ("arm" IN ('A', 'B')),
  ADD CONSTRAINT "sign_up_counts_device_check" CHECK ("device" IN ('phone', 'desktop')),
  ADD CONSTRAINT "sign_up_counts_steps_check" CHECK (
    "reached" >= 0 AND "shown" >= 0 AND "closed" >= 0
    AND "code_requested" >= 0 AND "code_confirmed" >= 0 AND "account_created" >= 0
  );

ALTER TABLE "identity"."sign_up_sources"
  ADD CONSTRAINT "sign_up_sources_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "sign_up_sources_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "sign_up_sources_source_check" CHECK ("source" IN ('popup', 'cart', 'checkout', 'follow', 'other')),
  ADD CONSTRAINT "sign_up_sources_arm_check" CHECK ("arm" IN ('A', 'B'));

ALTER TABLE "reporting"."guest_sign_up_days"
  ADD CONSTRAINT "guest_sign_up_days_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "guest_sign_up_days_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "guest_sign_up_days_source_check" CHECK ("source" IN ('popup', 'cart', 'checkout', 'follow', 'other')),
  ADD CONSTRAINT "guest_sign_up_days_arm_check" CHECK ("arm" IN ('A', 'B', 'none')),
  ADD CONSTRAINT "guest_sign_up_days_signed_up_check" CHECK ("signed_up" > 0 AND "ordered" BETWEEN 0 AND "signed_up");

-- Grants. A count is inserted on the first step of its day, then only its counters and time change
-- (the upsert). A source row is written with its account; a claimed account's row is replaced or
-- removed. A roll-up day is written once and never changed. The purges delete.
GRANT SELECT, INSERT, UPDATE ("reached", "shown", "closed", "code_requested", "code_confirmed", "account_created", "updated_at"), DELETE ON TABLE "engagement"."sign_up_counts" TO "mondapac_app";
GRANT SELECT, INSERT, UPDATE ("source", "arm", "created_day"), DELETE ON TABLE "identity"."sign_up_sources" TO "mondapac_app";
GRANT SELECT, INSERT, DELETE ON TABLE "reporting"."guest_sign_up_days" TO "mondapac_app";
