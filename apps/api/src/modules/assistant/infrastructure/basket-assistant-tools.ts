import { minorUnitExponent, money } from '@mondapac/shared-kernel';
import type { CallContext, Money } from '@mondapac/shared-kernel';
import type { AssistantTools, ToolOutcome } from '../application/ports/assistant-tools';
import type { BasketSources } from '../application/ports/basket-sources';
import {
  attachSellUnits,
  offerIdsOf,
  type SellUnit,
  type SellUnitsByOffer,
} from '../domain/basket-units';
import {
  planBasket,
  planCurrencyOf,
  type BasketGoal,
  type BasketItem,
  type BasketProposal,
} from '../domain/plan-basket';
import { normaliseText } from '../domain/pack-size';
import {
  applyDietConstraint,
  dietConstraintOf,
  type BasketDietSummary,
  type DietConstraint,
  type DietRequest,
} from '../domain/diet-constraint';
import type { ToolRequest } from '../domain/tools';

/** Lines are searched this many at a time, and the whole plan is cut after this long. */
const SEARCH_CONCURRENCY = 4;
export const PLAN_TIMEOUT_MS = 12_000;
/** The sell units of a plan are read for at most this long after the plan itself is done. */
export const UNIT_TIMEOUT_MS = 4_000;
/** Plans running at once in this process; more are refused as failed (load shed, not queued). */
export const MAX_CONCURRENT_PLANS = 8;
/** Offers whose sell units one plan reads (a 40-line list has at most 40 picks and 80 options). */
const MAX_UNIT_READS = 60;

/** Plans one signed-in buyer may run at once; guests have no id and share one bucket per Market. */
export const MAX_PLANS_PER_BUYER = 2;
export const MAX_PLANS_PER_GUEST_BUCKET = 4;

/** Who the plan counts against: the account, or the guest bucket of the Market. */
function budgetOf(context: CallContext): { key: string; cap: number } {
  const actor = context.actor;
  if (actor.kind === 'authenticated') {
    return { key: `${actor.marketId}:${actor.accountId}`, cap: MAX_PLANS_PER_BUYER };
  }
  return { key: `${actor.marketId}:guest`, cap: MAX_PLANS_PER_GUEST_BUCKET };
}

const failed: ToolOutcome = Object.freeze({
  forModel: JSON.stringify({ error: 'could not read the store; say so and do not guess' }),
  isError: true,
  cards: [],
  notices: ['tool-failed' as const],
});

/**
 * The buyer's saved food preferences may not be used for a basket yet: they agreed to an older
 * text. The model reads exactly what it reads of any failed plan, so it never learns that a
 * profile exists; only the buyer sees the notice, which is not stored with the conversation.
 */
export const foodConsentNeeded: ToolOutcome = Object.freeze({
  ...failed,
  notices: ['food-consent' as const],
});

/** The buyer's budget (major units) as Money in the plan's currency; null when there is none. */
function budgetMoney(budget: number | null, currency: string | null): Money | null {
  if (budget === null || currency === null) return null;
  const minor = Math.round(budget * 10 ** minorUnitExponent(currency));
  return minor > 0 ? money(BigInt(minor), currency) : null;
}

/** A diet was asked but the Market shows no food facts to buyers (or the switch is off). */
const dietUnavailable: ToolOutcome = Object.freeze({
  forModel: JSON.stringify({
    error:
      'diet and allergy filters are not available in this store; say so, plan nothing, and give ' +
      'no advice about allergens or diets',
  }),
  isError: true,
  cards: [],
  notices: [],
});

/** The diet part of a plan: the constraint, and whose profile it used. */
interface PlanDiet {
  readonly constraint: DietConstraint;
  readonly profile: BasketDietSummary['profile'];
}

/** What the model reads of a plan: how many lines, never a product, store, price or total. */
function summaryForModel(proposal: BasketProposal, diet: BasketDietSummary | null, asked: boolean) {
  const found = proposal.stores.reduce((sum, store) => sum + store.lines.length, 0);
  return {
    shownToBuyer: 'the basket card; the buyer decides what goes into the cart',
    lines: proposal.itemCount,
    found,
    unsure: proposal.uncertain.length,
    notFound: proposal.notFound.length,
    notFoundLines: proposal.notFound.map(({ text }) => text.slice(0, 80)),
    cartMode: proposal.mode,
    goal: proposal.goal,
    ...(proposal.budget === null
      ? {}
      : { withinBudget: proposal.budget.within, leftOutForBudget: proposal.budget.left.length }),
    ...(proposal.mode === 'single-store'
      ? { otherStoresShown: proposal.alternativeStores.length }
      : {}),
    // Counts only, and only for a diet the buyer asked in this conversation: the model never
    // learns which product fits what, nor anything of a saved profile (R1, R13; Hassan, PR 2060).
    ...(diet === null || !asked
      ? {}
      : {
          dietFilterShownOnCard: true,
          leftOutForMissingFoodData: diet.excludedNotRecorded,
          leftOutNotMatching: diet.excludedNotMatching,
          note: 'never say a product is free of anything or fits a diet; the card asks the buyer to check the label',
        }),
  };
}

/**
 * Adds `plan_basket` to another {@link AssistantTools}: every other tool is passed on unchanged.
 * The model sends only the parsed list; the server searches each line with the buyer's own
 * `CallContext`, plans the basket in the domain and returns a `basket-proposal` card. It reads,
 * never writes: the cart changes only when the buyer clicks in the storefront (R4).
 */
export class BasketAssistantTools implements AssistantTools {
  private running = 0;
  private readonly runningBy = new Map<string, number>();

  constructor(
    private readonly inner: AssistantTools,
    private readonly sources: BasketSources,
    private readonly timeoutMs = PLAN_TIMEOUT_MS,
    private readonly unitTimeoutMs = UNIT_TIMEOUT_MS,
  ) {}

  async run(context: CallContext, request: ToolRequest): Promise<ToolOutcome> {
    if (request.tool !== 'plan_basket') return this.inner.run(context, request);
    // A diet only with the Market's switch on (the conversation refuses it before; defence in depth).
    if (!request.dietBasket && request.diet !== null) return dietUnavailable;
    if (this.running >= MAX_CONCURRENT_PLANS) return failed;
    const budget = budgetOf(context);
    const mine = this.runningBy.get(budget.key) ?? 0;
    if (mine >= budget.cap) return failed;
    this.runningBy.set(budget.key, mine + 1);
    this.running += 1;
    const state = { stopped: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const timeout = new Promise<null>((resolve) => {
        timer = setTimeout(() => {
          // Stop searching at the next batch: a timed-out plan must not keep working.
          state.stopped = true;
          resolve(null);
        }, this.timeoutMs);
      });
      const work = (async () => {
        const diet = await this.dietOf(context, request.diet, request.dietBasket);
        if (diet === 'failed' || diet === 'unavailable' || diet === 'consent') return diet;
        return this.plan(context, request, state, diet);
      })();
      const planned = await Promise.race([work, timeout]);
      clearTimeout(timer);
      if (planned === 'unavailable') return dietUnavailable;
      if (planned === 'consent') return foodConsentNeeded;
      if (planned === null || planned === 'failed') return failed;
      // The sell units have a budget of their own: a slow read leaves units out of the card,
      // it never turns a plan that is done into a failure.
      const units = await this.readUnitsWithin(context, offerIdsOf(planned.proposal));
      const proposal = attachSellUnits(planned.proposal, units);
      return {
        forModel: JSON.stringify(summaryForModel(proposal, planned.diet, request.diet !== null)),
        isError: false,
        cards: [
          planned.diet === null
            ? { kind: 'basket-proposal', proposal }
            : { kind: 'basket-proposal', proposal, diet: planned.diet },
        ],
        notices: [],
      };
    } catch {
      return failed;
    } finally {
      state.stopped = true;
      this.running -= 1;
      const left = (this.runningBy.get(budget.key) ?? 1) - 1;
      if (left <= 0) this.runningBy.delete(budget.key);
      else this.runningBy.set(budget.key, left);
      clearTimeout(timer);
    }
  }

  /**
   * The diet part of a plan (stage 5), or null when there is none: the Market's switch is off, or
   * nothing is asked and nothing is saved. With the switch on, a signed-in buyer's saved profile
   * (DA5) always applies, its allergies included, even when the buyer asked for no diet now.
   * `failed`: the profile could not be read (fail closed: never plan as if none were saved).
   * `consent`: a profile is saved under a text that does not name a basket; nothing is planned,
   * whatever the buyer asks now. `unavailable`: a diet was asked but the Market shows no food facts to buyers.
   */
  private async dietOf(
    context: CallContext,
    request: DietRequest | null,
    dietBasket: boolean,
  ): Promise<PlanDiet | null | 'failed' | 'unavailable' | 'consent'> {
    if (!dietBasket) return null;
    const display = await this.sources.foodDisplay(context);
    if (display === 'unknown') {
      // A guest who asks for no diet has nothing to lose; anyone else gets no plan.
      return request === null && context.actor.kind !== 'authenticated' ? null : 'failed';
    }
    if (!display) return request === null ? null : 'unavailable';
    let saved = null;
    let profile: BasketDietSummary['profile'] = 'guest';
    if (context.actor.kind === 'authenticated') {
      const read = await this.sources.foodProfile(context);
      if (!read.ok) return read.error.code === 'consent-outdated' ? 'consent' : 'failed';
      saved = read.value;
      profile = saved === null ? 'none' : 'used';
    }
    const constraint = dietConstraintOf(saved, request);
    return constraint === null ? null : { constraint, profile };
  }

  private async plan(
    context: CallContext,
    request: {
      readonly items: readonly BasketItem[];
      readonly goal?: BasketGoal;
      readonly budget?: number | null;
    },
    state: { stopped: boolean },
    diet: PlanDiet | null,
  ): Promise<{ proposal: BasketProposal; diet: BasketDietSummary | null } | null | 'failed'> {
    const { items } = request;
    // One search per distinct line text; a repeated line reuses it.
    const keyOf = (item: BasketItem) => normaliseText(item.text).trim();
    const distinct = new Map<string, string>();
    for (const item of items) if (!distinct.has(keyOf(item))) distinct.set(keyOf(item), item.text);
    const keys = [...distinct.keys()];
    const results = new Map<string, Awaited<ReturnType<BasketSources['candidates']>>>();
    for (let start = 0; start < keys.length; start += SEARCH_CONCURRENCY) {
      if (state.stopped) return null;
      const batch = keys.slice(start, start + SEARCH_CONCURRENCY);
      const answers = await Promise.all(
        batch.map((key) => this.sources.candidates(context, distinct.get(key)!)),
      );
      batch.forEach((key, index) => results.set(key, answers[index]!));
    }
    const candidates = [];
    for (const item of items) {
      const answer = results.get(keyOf(item))!;
      if (!answer.ok) return null;
      candidates.push(answer.value);
    }
    let filtered: typeof candidates = candidates;
    let summary: BasketDietSummary | null = null;
    if (diet !== null) {
      if (state.stopped) return null;
      // Every result of every line is checked before the planner sees it (fail closed).
      const facts = await this.sources.dietFacts(
        context,
        candidates.flatMap((results) => results.map((candidate) => candidate.offerId)),
      );
      if (!facts.ok) return 'failed';
      const applied = applyDietConstraint(candidates, facts.value, diet.constraint, diet.profile);
      filtered = [...applied.candidates];
      summary = applied.summary;
    }
    const mode = await this.sources.cartMode(context);
    const goal = request.goal ?? 'best-match';
    const budget = budgetMoney(request.budget ?? null, planCurrencyOf(candidates));
    return {
      proposal: planBasket({ items, candidates: filtered, mode, goal, budget }),
      diet: summary,
    };
  }

  /**
   * The sell units of the proposed offers, a few at a time, within {@link UNIT_TIMEOUT_MS}; an offer
   * that cannot be read, or is not reached in time, has none (the card then carries null).
   */
  private async readUnitsWithin(
    context: CallContext,
    offerIds: readonly string[],
  ): Promise<SellUnitsByOffer> {
    const units = new Map<string, readonly SellUnit[]>();
    const state = { stopped: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        state.stopped = true;
        resolve();
      }, this.unitTimeoutMs);
    });
    const reading = (async () => {
      const wanted = offerIds.slice(0, MAX_UNIT_READS);
      for (let start = 0; start < wanted.length; start += SEARCH_CONCURRENCY) {
        if (state.stopped) break;
        const batch = wanted.slice(start, start + SEARCH_CONCURRENCY);
        const answers = await Promise.all(
          batch.map((id) => this.sources.units(context, id).catch(() => null)),
        );
        batch.forEach((id, index) => {
          const answer = answers[index];
          // A batch that ends after the deadline is dropped with the rest.
          if (!state.stopped && answer?.ok) units.set(id, answer.value);
        });
      }
    })();
    try {
      await Promise.race([reading, expired]);
    } finally {
      state.stopped = true;
      clearTimeout(timer);
    }
    return new Map(units);
  }
}
