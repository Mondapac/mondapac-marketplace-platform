-- Safety: a blocked statement fails instead of queueing.
SET lock_timeout = '5s';

-- Showcases phase 1 (design v5, section 5, «سلامت»): what each live showcase showed buyers at the
-- last check of search's 15-minute job: its own source, its fallback, or nothing (hidden, with the
-- reason). The job replaces a Market's rows in one unit; a row names the live version and state
-- counter it checked, so the admin list ignores a row that a publish, pause or resume made stale.
-- Counts only: no product, buyer or seller.
CREATE TABLE "storefront"."showcase_health" (
    "market_id" VARCHAR(8) NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "showcase_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "state_counter" INTEGER NOT NULL,
    "shown" TEXT NOT NULL,
    "reason" TEXT,
    "item_count" SMALLINT NOT NULL,
    "checked_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "showcase_health_pkey" PRIMARY KEY ("market_id", "showcase_id")
);

-- AddForeignKey
ALTER TABLE "storefront"."showcase_health" ADD CONSTRAINT "showcase_health_market_id_showcase_id_fkey" FOREIGN KEY ("market_id", "showcase_id") REFERENCES "storefront"."showcases"("market_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "storefront"."showcase_health"
  ADD CONSTRAINT "showcase_health_market_id_check" CHECK ("market_id" ~ '^[A-Z][A-Z0-9_]{1,7}$'),
  ADD CONSTRAINT "showcase_health_tenant_id_check" CHECK ("tenant_id" ~ '^[a-z][a-z0-9-]{1,31}$'),
  ADD CONSTRAINT "showcase_health_state_counter_check" CHECK ("state_counter" >= 0),
  ADD CONSTRAINT "showcase_health_shown_check" CHECK ("shown" IN ('source', 'fallback', 'hidden')),
  -- A reason exactly when hidden (IS NOT NULL: a NULL reason must not pass as unknown).
  ADD CONSTRAINT "showcase_health_reason_check" CHECK (
    ("shown" = 'hidden' AND "reason" IS NOT NULL AND "reason" IN ('too-few', 'source-unavailable'))
    OR ("shown" <> 'hidden' AND "reason" IS NULL)
  ),
  ADD CONSTRAINT "showcase_health_item_count_check" CHECK ("item_count" BETWEEN 0 AND 24);

GRANT SELECT, INSERT, DELETE ON TABLE "storefront"."showcase_health" TO "mondapac_app";
