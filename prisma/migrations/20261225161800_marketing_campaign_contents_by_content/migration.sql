-- Marketing plan PR 4.2, part 2 (docs/modules/marketing/notes.md): the buyer site asks which campaigns
-- hold a popup, slide or showcase. The table is new and small, so a plain index build is short.
SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- CreateIndex
CREATE INDEX "campaign_contents_market_id_content_id_idx" ON "marketing"."campaign_contents"("market_id", "content_id");
