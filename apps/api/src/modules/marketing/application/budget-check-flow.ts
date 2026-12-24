import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { budgetLevelOf, countSpend, levelRises, type BudgetLevel } from '../domain/budget';
import { campaignStateOf } from '../domain/campaign';
import { CampaignBudgetAlerted } from '../domain/events';
import type { CampaignRepository, WatchedCampaign } from './ports/campaign.repository';
import type { OfferSpend } from './ports/offer-spend';

export interface BudgetCheckDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly campaigns: CampaignRepository;
  readonly spend: OfferSpend;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface BudgetCheckReport {
  readonly checked: number;
  /** Promotions paused because their campaign's budget is used up. */
  readonly stopped: number;
  readonly alerted: number;
  /** Changed by an admin meanwhile, or not readable now: the next run takes them. */
  readonly skipped: number;
  /** The campaigns that could not be checked, each with the name of its error (never its text). */
  readonly failed: readonly { readonly campaignId: Id<'Campaign'>; readonly error: string }[];
}

const PAGE = 50;
/** An ended campaign is still read for a day, so refunds reach its spend. */
const AFTER_END_HOURS = 24;

type Outcome = 'off' | 'skipped' | { readonly stopped: number; readonly alerted: boolean };

/**
 * One check of every started campaign of the Market: reads what the platform paid through its
 * promotions while it ran, writes that on the campaign, tells the admins when it reaches 80% and
 * the whole budget, and pauses its live promotions while the budget is used up. After its end the
 * promotions go on by themselves: only a refund still counts, and nobody is told anything. A
 * promotion that an admin starts again before raising the budget is paused at the next check. The
 * check is behind by one interval at most, so a campaign can pass its budget by what is spent in
 * that time; a promotion's own budget has no such gap.
 */
export async function checkCampaignBudgets(
  deps: BudgetCheckDependencies,
  context: CallContext,
): Promise<Result<BudgetCheckReport, never>> {
  const now = deps.clock.now();
  const failed: { campaignId: Id<'Campaign'>; error: string }[] = [];
  const report = { checked: 0, stopped: 0, alerted: 0, skipped: 0, failed };
  let after: Id<'Campaign'> | null = null;
  for (;;) {
    const from: Id<'Campaign'> | null = after;
    const page: Result<readonly WatchedCampaign[], never> = await deps.unitOfWork.run(
      context.market,
      async () =>
        ok(
          await deps.campaigns.watched(
            context.market,
            { startedBy: now, endsAfter: now.subtract({ hours: AFTER_END_HOURS }), after: from },
            PAGE,
          ),
        ),
      { readOnly: true },
    );
    if (!page.ok) return page;
    for (const watched of page.value) {
      // One campaign that cannot be checked does not keep the others from their limit.
      let outcome: Outcome;
      try {
        outcome = await checkOne(deps, context, watched);
      } catch (error) {
        failed.push({ campaignId: watched.campaign.id, error: errorName(error) });
        continue;
      }
      // Promotions are off in the whole Market: nothing is spent and nothing can be stopped.
      if (outcome === 'off') return ok(report);
      if (outcome === 'skipped') {
        report.skipped += 1;
        continue;
      }
      report.checked += 1;
      report.stopped += outcome.stopped;
      if (outcome.alerted) report.alerted += 1;
    }
    const last = page.value.at(-1);
    if (last === undefined || page.value.length < PAGE) return ok(report);
    after = last.campaign.id;
  }
}

/** The name of an error, or of the one behind it. */
function errorName(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown';
  return error.cause instanceof Error ? error.cause.name : error.name;
}

async function checkOne(
  deps: BudgetCheckDependencies,
  context: CallContext,
  { campaign, links, unlinkedMinor }: WatchedCampaign,
): Promise<Outcome> {
  const { market } = context;
  const running = campaignStateOf(campaign, deps.clock.now()) === 'RUNNING';
  const promotionIds = links.map((link) => link.promotionId);
  const read = await deps.spend.platformSpentOf(context, promotionIds);
  if (!read.ok) return read.error === 'off' ? 'off' : 'skipped';
  const counted = links.map((link) => {
    const platformSpent = read.value.get(link.promotionId);
    if (platformSpent === undefined) return link;
    const now = countSpend(link, platformSpent);
    // What a promotion spends after the end is its own: the count only follows a refund down.
    if (!running && now.spentMinor > link.spentMinor) return link;
    return { ...link, ...now };
  });
  const spentMinor = counted.reduce((sum, link) => sum + link.spentMinor, unlinkedMinor);
  const level = budgetLevelOf(spentMinor, campaign.budgetMinor);

  let stopped = 0;
  if (level === 'USED_UP' && running) {
    // An admin may have raised the budget since the page was read: then nothing is stopped.
    if (!(await isCurrent(deps, context, campaign))) return 'skipped';
    // Before the reading is written: if this fails, the next run finds the alert still to give.
    const stop = await deps.spend.stop(context, campaign.id, promotionIds);
    if (!stop.ok) return stop.error === 'off' ? 'off' : 'skipped';
    stopped = stop.value;
  }

  const alerted = running && levelRises(campaign.spend.level, level);
  const written = await deps.unitOfWork.run<boolean, never>(market, async () => {
    const now = deps.clock.now();
    const reading = {
      spentMinor,
      level,
      at: now,
      links: counted.filter((link, index) => {
        const before = links[index]!;
        return link.fromMinor !== before.fromMinor || link.spentMinor !== before.spentMinor;
      }),
    };
    if (!(await deps.campaigns.recordSpend(market, campaign.id, campaign.version, reading))) {
      return ok(false);
    }
    if (alerted) {
      await deps.outbox.append(context, [
        CampaignBudgetAlerted.record({
          aggregateId: deps.ids.next(),
          aggregateVersion: 1,
          occurredAt: now,
          payload: { campaignId: campaign.id, alert: alertOf(level) },
        }),
      ]);
    }
    return ok(true);
  });
  return written.ok && written.value ? { stopped, alerted } : 'skipped';
}

async function isCurrent(
  deps: BudgetCheckDependencies,
  { market }: CallContext,
  { id, version }: WatchedCampaign['campaign'],
): Promise<boolean> {
  const found = await deps.unitOfWork.run<boolean, never>(
    market,
    async () => ok((await deps.campaigns.find(market, id))?.version === version),
    { readOnly: true },
  );
  return found.ok && found.value;
}

const alertOf = (level: BudgetLevel) => (level === 'USED_UP' ? 'used-up' : 'near-limit');
