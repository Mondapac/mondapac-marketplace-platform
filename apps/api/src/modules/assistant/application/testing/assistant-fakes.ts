import { createHash } from 'node:crypto';
import { encodePayload, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, PendingEvent, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { NO_PERMISSION_KEYS } from '../../../../platform/events/outbox-writer';
import { ASSISTANT_EVENTS } from '../../domain/events';
import type { ModelRequest, ModelTurn } from '../../../../platform/ai/model-provider';
import type { AssistantCard } from '../../domain/cards';
import type { ToolRequest } from '../../domain/tools';
import type {
  AssistantRuntime,
  ModelAnswer,
  RuntimeAvailability,
} from '../ports/assistant-runtime';
import type { AssistantTools, ToolOutcome } from '../ports/assistant-tools';
import type {
  ConversationCursor,
  ConversationListPage,
  ConversationRecord,
  ConversationRepository,
  ConversationSummary,
  StoredMessage,
  StoredRole,
  TranscriptMessage,
} from '../ports/conversation.repository';
import type {
  SellerAssistantEntitlements,
  SellerAssistantGrant,
  SellerAssistantRuntime,
  SellerFileRuntime,
  SellerAssistantTools,
  SellerSettingsRecord,
  SellerSettingsRepository,
  SellerToolOutcome,
  SellerUsageRepository,
} from '../ports/seller-assistant';
import type { SellerReadToolRequest } from '../../domain/seller-tools';
import type {
  PriceListBarcodeMatch,
  PriceListNameMatch,
  PriceListSkuMatch,
  OwnOfferValues,
  PriceListSource,
  PriceListSourceFailure,
  PriceListTable,
} from '../ports/price-list-source';
import type { SellerTodaySource } from '../ports/seller-today';
import type {
  ChangeSetAccess,
  ChangeSetHolder,
  ChangeSetRepository,
} from '../ports/change-set.repository';
import {
  targetKey,
  type ChangeSet,
  type ChangeSetRight,
  type StoredChangeSet,
} from '../../domain/change-set';
import {
  DEFAULT_SELLER_ASSISTANT_SETTINGS,
  type SellerAssistantSettings,
} from '../../domain/seller-assistant-settings';
import type { Feedback } from '../../domain/feedback';
import type { UnansweredCandidate } from '../../domain/insights';
import type { FeedbackRepository } from '../ports/feedback.repository';
import type { DayInsight, FeedbackInsight, InsightsRepository } from '../ports/insights.repository';
import type { GuestTokens } from '../ports/guest-tokens';
import type { MarketCalendar } from '../ports/market-calendar';
import type { MessageLimits } from '../ports/message-limits';
import type { ListPhotoPreparer, ListPhotoRefusal, ListPhotoRuntime } from '../ports/list-photo';
import type { PreviewTokens } from '../ports/preview-tokens';
import type { AssistantBlockedWords } from '../ports/blocked-words';
import type { QuickPrompts } from '../ports/quick-prompts';
import type { SpendRepository, SpendTotals } from '../ports/spend.repository';

// In-memory ports of the assistant for the use-case specs: the fake model answers from a script
// and records every request it was sent, so a spec can check what would reach a provider.

/** A stored role as a history or a transcript gives it: the user's side or the assistant's. */
const userOrAssistant = (role: StoredRole): 'buyer' | 'assistant' =>
  role === 'assistant' || role === 'seller-assistant' ? 'assistant' : 'buyer';

/** A model that answers from a script; an exhausted script answers a plain text. */
export class FakeRuntime implements AssistantRuntime {
  key = true;
  /** The Market has a list for the chat task type with a usable route (false: no route). */
  routed = true;
  priced = true;
  readonly requests: ModelRequest[] = [];
  readonly script: (ModelAnswer | ((request: ModelRequest) => ModelAnswer))[] = [];

  apiKeyConfigured() {
    return this.key;
  }
  /**
   * A full AI budget cap, as the gateway answers it through `GatewayAssistantRuntime`:
   * `availability` is `over-budget` (status over-budget) and `complete` is unavailable at no cost
   * (run over-budget).
   */
  overBudget = false;
  /** When set, `availability` fails inside an open unit, as the real gateway answers off there. */
  unitOfWork?: { readonly open: number };
  readonly turnIds: string[] = [];
  availability(): Promise<RuntimeAvailability> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('availability() called inside a unit of work'));
    }
    if (!(this.key && this.priced && this.routed)) return Promise.resolve('off');
    return Promise.resolve(this.overBudget ? 'over-budget' : 'on');
  }
  complete(
    _context: CallContext,
    request: ModelRequest,
    _timeoutMs?: number,
    turnId?: string,
  ): Promise<ModelAnswer> {
    this.requests.push(structuredClone(request));
    if (turnId !== undefined) this.turnIds.push(turnId);
    if (this.overBudget) {
      return Promise.resolve({ ok: false, failure: 'unavailable', costMicroUsd: 0 });
    }
    const next = this.script.shift();
    if (next === undefined) return Promise.resolve(answer({ text: 'How can I help?' }));
    return Promise.resolve(typeof next === 'function' ? next(request) : next);
  }
}

/** A model answer: text, tool calls, a stop reason and a cost. */
export function answer(turn: {
  text?: string;
  calls?: { id: string; name: string; input: unknown }[];
  stop?: ModelTurn['stop'];
  costMicroUsd?: number;
}): ModelAnswer {
  const blocks: ModelTurn['blocks'][number][] = [];
  if (turn.text !== undefined) blocks.push({ type: 'text', text: turn.text });
  for (const call of turn.calls ?? []) blocks.push({ type: 'tool-call', ...call });
  return {
    ok: true,
    costMicroUsd: turn.costMicroUsd ?? 100,
    turn: {
      blocks,
      stop: turn.stop ?? (turn.calls?.length ? 'tool-use' : 'end'),
      usage: { inputTokens: 1000, outputTokens: 100 },
    },
  };
}

/** The tools, answering fixed outcomes and recording each request with its caller's context. */
export class FakeTools implements AssistantTools {
  readonly runs: { context: CallContext; request: ToolRequest }[] = [];
  failing = false;
  /** A product search answers no products and says so. */
  emptySearch = false;
  products: AssistantCard[] = [];
  /** A fixed outcome per tool name, for the tools without a built-in answer here. */
  readonly outcomes = new Map<string, ToolOutcome>();

  run(context: CallContext, request: ToolRequest): Promise<ToolOutcome> {
    this.runs.push({ context, request });
    const fixed = this.outcomes.get(request.tool);
    if (fixed !== undefined) return Promise.resolve(fixed);
    if (this.failing) {
      return Promise.resolve({
        forModel: '{"error":"x"}',
        isError: true,
        cards: [],
        notices: ['tool-failed'],
      });
    }
    switch (request.tool) {
      case 'support_contact':
        return Promise.resolve({
          forModel: '{}',
          isError: false,
          cards: [{ kind: 'support', email: 'help@example.com' }],
          notices: [],
        });
      case 'search_products':
        return Promise.resolve({
          forModel: JSON.stringify({ products: this.products.map(() => ({ name: 'x' })) }),
          isError: false,
          cards: this.products,
          notices: [],
          ...(this.emptySearch ? { noResults: true } : {}),
        });
      default:
        return Promise.resolve({ forModel: '{}', isError: false, cards: [], notices: [] });
    }
  }
}

/** Conversations and messages in memory; text is kept as is (encryption is the adapter's). */
export class MemoryConversations implements ConversationRepository {
  readonly rows = new Map<
    string,
    ConversationRecord & { market: string; startedAt: Temporal.Instant; lastAt: Temporal.Instant }
  >();
  readonly messages = new Map<
    string,
    (Omit<StoredMessage, 'role'> & {
      role: StoredRole;
      cards: readonly string[];
      notices: readonly string[];
      emptySearch: boolean;
    })[]
  >();
  /** When each stored message was written, in the same order as `messages`. */
  readonly times = new Map<string, Temporal.Instant[]>();
  /** Conversations whose key was destroyed (their messages read as nothing). */
  readonly destroyed = new Set<string>();

  spent(_market: MarketContext, id: string) {
    return Promise.resolve(this.destroyed.has(id));
  }
  find(market: MarketContext, id: string) {
    const row = this.rows.get(id);
    return Promise.resolve(
      row === undefined || row.market !== market.marketId
        ? null
        : { ...row, lastMessageAt: row.lastAt },
    );
  }
  listByAccount(
    market: MarketContext,
    accountId: string,
    query: {
      visibleSince: ReadonlyMap<number, Temporal.Instant>;
      after: ConversationCursor | null;
      limit: number;
    },
  ): Promise<ConversationListPage> {
    const newestFirst = (a: { lastAt: Temporal.Instant; id: string }, b: typeof a) =>
      Temporal.Instant.compare(b.lastAt, a.lastAt) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const { after } = query;
    const rows = [...this.rows.values()]
      .filter((row) => {
        if (row.market !== market.marketId) return false;
        if (row.owner.kind !== 'account' || row.owner.accountId !== accountId) return false;
        const since = query.visibleSince.get(row.retentionDays);
        if (row.retentionDays === 0 || since === undefined) return false;
        if (Temporal.Instant.compare(row.lastAt, since) < 0) return false;
        return (
          after === null || newestFirst({ lastAt: after.lastMessageAt, id: after.id }, row) < 0
        );
      })
      .sort(newestFirst);
    const page = rows.slice(0, Math.max(0, query.limit));
    const last = rows.length > page.length ? page.at(-1) : undefined;
    return Promise.resolve({
      next: last === undefined ? null : { lastMessageAt: last.lastAt, id: last.id },
      rows: page
        .filter((row) => !this.destroyed.has(row.id))
        .map((row): ConversationSummary => ({
          id: row.id,
          turns: row.turns,
          startedAt: row.startedAt,
          lastMessageAt: row.lastAt,
          firstBuyerText:
            (this.messages.get(row.id) ?? []).find((message) => message.role === 'buyer')?.text ??
            null,
        })),
    });
  }
  transcript(_market: MarketContext, id: string): Promise<readonly TranscriptMessage[]> {
    if (this.destroyed.has(id)) return Promise.resolve([]);
    const row = this.rows.get(id);
    return Promise.resolve(
      (this.messages.get(id) ?? []).map((message, index) => ({
        position: index + 1,
        role: userOrAssistant(message.role),
        text: message.text,
        cards: message.cards,
        at: this.timeOf(id, index, row?.lastAt),
      })),
    );
  }
  private timeOf(id: string, index: number, fallback: Temporal.Instant | undefined) {
    const at = this.times.get(id)?.[index] ?? fallback;
    if (at === undefined) throw new Error(`no time stored for message ${index} of ${id}`);
    return at;
  }
  deleteOwn(market: MarketContext, id: string, accountId: string) {
    const row = this.rows.get(id);
    if (
      row === undefined ||
      row.market !== market.marketId ||
      row.owner.kind !== 'account' ||
      row.owner.accountId !== accountId
    ) {
      return Promise.resolve(false);
    }
    this.rows.delete(id);
    this.messages.delete(id);
    this.times.delete(id);
    if (row.retentionDays > 0) this.destroyed.add(id);
    return Promise.resolve(true);
  }
  async eraseOfAccount(market: MarketContext, accountId: string, limit: number) {
    const own = [...this.rows]
      .filter(
        ([, row]) =>
          row.market === market.marketId &&
          row.owner.kind === 'account' &&
          row.owner.accountId === accountId,
      )
      .slice(0, limit);
    for (const [id] of own) await this.deleteOwn(market, id, accountId);
    return own.length;
  }
  create(
    market: MarketContext,
    conversation: ConversationRecord & { startedAt: Temporal.Instant },
  ) {
    if (this.rows.has(conversation.id)) return Promise.resolve(false);
    if (conversation.retentionDays > 0 && this.destroyed.has(conversation.id)) {
      return Promise.resolve(false);
    }
    this.started.set(conversation.id, conversation.startedAt);
    this.rows.set(conversation.id, {
      ...conversation,
      market: market.marketId,
      lastAt: conversation.startedAt,
    });
    return Promise.resolve(true);
  }
  history(_market: MarketContext, id: string, limit: number) {
    return Promise.resolve(
      (this.messages.get(id) ?? [])
        .slice(-limit)
        .map(({ role, text }): StoredMessage => ({ role: userOrAssistant(role), text })),
    );
  }
  countTurn(_market: MarketContext, id: string, expectedTurns: number, at: Temporal.Instant) {
    const row = this.rows.get(id);
    if (row === undefined || row.turns !== expectedTurns) return Promise.resolve(false);
    this.rows.set(id, { ...row, turns: expectedTurns + 1, lastAt: at });
    return Promise.resolve(true);
  }
  append(
    _market: MarketContext,
    id: string,
    message: Parameters<ConversationRepository['append']>[2],
  ) {
    const list = this.messages.get(id) ?? [];
    list.push({
      role: message.role,
      text: message.text,
      cards: message.cards,
      notices: message.notices ?? [],
      emptySearch: message.emptySearch ?? false,
    });
    this.messages.set(id, list);
    this.times.set(id, [...(this.times.get(id) ?? []), message.at]);
    return Promise.resolve();
  }
  /** When each conversation started, for the admin's read (set by `create`). */
  readonly started = new Map<string, Temporal.Instant>();
  datesOfAccount(
    market: MarketContext,
    accountId: Id<'Account'>,
    direction: 'asc' | 'desc',
    window: { readonly offset: number; readonly limit: number },
  ) {
    const sign = direction === 'asc' ? 1 : -1;
    return Promise.resolve(
      this.ofAccount(market, accountId)
        .map(([id, row]) => ({ id, startedAt: this.started.get(id)!, lastMessageAt: row.lastAt }))
        .sort(
          (a, b) =>
            sign * (Temporal.Instant.compare(a.startedAt, b.startedAt) || a.id.localeCompare(b.id)),
        )
        .slice(window.offset, window.offset + window.limit)
        .map(({ startedAt, lastMessageAt }) => ({ startedAt, lastMessageAt })),
    );
  }
  countOfAccount(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.ofAccount(market, accountId).length);
  }
  private ofAccount(market: MarketContext, accountId: Id<'Account'>) {
    return [...this.rows].filter(
      ([, row]) =>
        row.market === market.marketId &&
        row.owner.kind === 'account' &&
        row.owner.accountId === accountId,
    );
  }
  purgeExpired(
    market: MarketContext,
    now: Temporal.Instant,
    currentDays: { customer: number; guest: number; seller: number },
    limit: number,
  ) {
    let purged = 0;
    for (const [id, row] of this.rows) {
      if (purged >= limit || row.market !== market.marketId) continue;
      const kind =
        row.owner.kind === 'account'
          ? 'customer'
          : row.owner.kind === 'seller-user'
            ? 'seller'
            : 'guest';
      const days = Math.max(1, Math.min(row.retentionDays, currentDays[kind]));
      if (Temporal.Instant.compare(row.lastAt.add({ hours: 24 * days }), now) < 0) {
        this.rows.delete(id);
        this.messages.delete(id);
        if (row.retentionDays > 0) this.destroyed.add(id);
        purged += 1;
      }
    }
    return Promise.resolve(purged);
  }
}

/** Spend per Market and day in memory. */
export class MemorySpend implements SpendRepository {
  readonly days = new Map<
    string,
    {
      microUsd: number;
      conversations: number;
      autoOff: { at: Temporal.Instant; cap: 'daily' | 'monthly' } | null;
    }
  >();

  #key = (market: MarketContext, day: Temporal.PlainDate) => `${market.marketId}:${day.toString()}`;

  totals(market: MarketContext, day: Temporal.PlainDate): Promise<SpendTotals> {
    let month = 0;
    let lastAutoOff: SpendTotals['lastAutoOff'] = null;
    for (const [key, value] of this.days) {
      const [marketId, date] = key.split(':') as [string, string];
      if (marketId !== market.marketId) continue;
      const plain = Temporal.PlainDate.from(date);
      if (
        plain.year === day.year &&
        plain.month === day.month &&
        Temporal.PlainDate.compare(plain, day) <= 0
      ) {
        month += value.microUsd;
      }
      if (
        value.autoOff !== null &&
        (lastAutoOff === null || Temporal.Instant.compare(value.autoOff.at, lastAutoOff.at) > 0)
      ) {
        lastAutoOff = value.autoOff;
      }
    }
    const today = this.days.get(this.#key(market, day));
    return Promise.resolve({
      todayMicroUsd: today?.microUsd ?? 0,
      monthMicroUsd: month,
      conversationsToday: today?.conversations ?? 0,
      lastAutoOff,
    });
  }
  add(
    market: MarketContext,
    day: Temporal.PlainDate,
    spend: Parameters<SpendRepository['add']>[2],
  ) {
    const key = this.#key(market, day);
    const row = this.days.get(key) ?? { microUsd: 0, conversations: 0, autoOff: null };
    this.days.set(key, {
      ...row,
      microUsd: row.microUsd + spend.microUsd,
      conversations: row.conversations + spend.conversations,
    });
    return Promise.resolve();
  }
  /**
   * The gateway's cap answer for the chat (G4d2): what a test sets (`capFull`), and how many times
   * it was asked; `capFailing` makes the read throw. Rejects inside an open unit, as the real one.
   */
  capFull: 'daily' | 'monthly' | null = null;
  capFailing = false;
  capReads = 0;
  unitOfWork?: { readonly open: number };
  capReached(): Promise<'daily' | 'monthly' | null> {
    this.capReads += 1;
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('capReached() called inside a unit of work'));
    }
    if (this.capFailing) return Promise.reject(new Error('gateway caps down'));
    return Promise.resolve(this.capFull);
  }
  markAutoOff(
    market: MarketContext,
    day: Temporal.PlainDate,
    cap: 'daily' | 'monthly',
    at: Temporal.Instant,
  ) {
    const key = this.#key(market, day);
    const row = this.days.get(key) ?? { microUsd: 0, conversations: 0, autoOff: null };
    if (row.autoOff !== null) return Promise.resolve(false);
    this.days.set(key, { ...row, autoOff: { at, cap } });
    return Promise.resolve(true);
  }
}

/** Counts per subject, with no window: a spec sets the counts it needs. */
export class MemoryLimits implements MessageLimits {
  readonly counts = new Map<string, number>();
  failing = false;
  count(subject: string) {
    if (this.failing) return Promise.reject(new Error('counter down'));
    const count = (this.counts.get(subject) ?? 0) + 1;
    this.counts.set(subject, count);
    return Promise.resolve({ count, retryAfterSeconds: 120 });
  }
  /** The photo counters, kept apart under a `photo|` prefix. */
  countPhoto(subject: string) {
    return this.count(`photo|${subject}`);
  }
}

/** Tokens numbered in order; the hash is the real SHA-256. */
export class SequenceGuestTokens implements GuestTokens {
  #next = 0;
  issue() {
    const token = `guest-token-${String(this.#next++).padStart(31, '0')}`;
    return { token, hash: this.hashOf(token)! };
  }
  hashOf(token: string) {
    return /^[A-Za-z0-9_-]{43}$/.test(token)
      ? createHash('sha256').update(token).digest('hex')
      : null;
  }
}

/** Collects events with their Market, each checked against its definition as the writer does. */
export class RecordingOutbox implements OutboxWriter {
  readonly events: (PendingEvent & { marketId: string })[] = [];
  append(context: CallContext, events: readonly PendingEvent[]): Promise<void> {
    for (const event of events) {
      const definition = ASSISTANT_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, NO_PERMISSION_KEYS);
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push({ ...event, marketId: context.market.marketId });
    }
    return Promise.resolve();
  }
}

/**
 * Fixed prompts shaped like the fixtures: ZZ answers Japanese (its default, with no English
 * catalogue), AU English unless asked for `ja`; records each tag asked.
 */
export class FixedQuickPrompts implements QuickPrompts {
  static readonly JA = ['今週の特売は？'];
  static readonly EN = ['What is on special?'];
  readonly asked: (string | null)[] = [];
  forBuyer(market: MarketContext, lang: string | null) {
    this.asked.push(lang);
    return market.marketId === 'ZZ' || lang?.startsWith('ja')
      ? FixedQuickPrompts.JA
      : FixedQuickPrompts.EN;
  }
}

/** The assistant's blocked words: a list the test sets (empty by default). */
export class FixedBlockedWords implements AssistantBlockedWords {
  terms: readonly string[] = [];
  termsFor() {
    return this.terms;
  }
}

/**
 * Preview tokens: `preview:<Market>:<expiry ms>`, valid until the expiry and for that Market only;
 * `available` switches the key off.
 */
export class FakePreviewTokens implements PreviewTokens {
  available_ = true;
  available() {
    return this.available_;
  }
  issue(market: MarketContext, now: Temporal.Instant) {
    if (!this.available_) return null;
    const expiresAt = now.add({ minutes: 30 });
    return { token: `preview:${market.marketId}:${expiresAt.epochMilliseconds}`, expiresAt };
  }
  verify(market: MarketContext, token: unknown, now: Temporal.Instant) {
    if (!this.available_ || typeof token !== 'string') return false;
    const [kind, marketId, expiry] = token.split(':');
    return (
      kind === 'preview' && marketId === market.marketId && Number(expiry) > now.epochMilliseconds
    );
  }
}

/** The day in UTC. */
export class UtcCalendar implements MarketCalendar {
  dayOf(_market: MarketContext, at: Temporal.Instant) {
    return at.toZonedDateTimeISO('UTC').toPlainDate();
  }
  startOf(_market: MarketContext, day: Temporal.PlainDate) {
    return day.toZonedDateTime('UTC').toInstant();
  }
}

/** Thumbs in memory, keyed by conversation and position; only assistant messages take one. */
export class MemoryFeedback implements FeedbackRepository {
  readonly rows = new Map<string, Feedback & { at: Temporal.Instant }>();
  constructor(private readonly conversations: MemoryConversations) {}

  save(
    _market: MarketContext,
    conversationId: string,
    position: number,
    feedback: Feedback,
    at: Temporal.Instant,
  ) {
    const message = this.conversations.messages.get(conversationId)?.[position - 1];
    if (message === undefined || message.role !== 'assistant') return Promise.resolve(false);
    this.rows.set(`${conversationId}:${position}`, { ...feedback, at });
    return Promise.resolve(true);
  }
}

/** Insights read from fixed answers a spec sets. */
export class FakeInsights implements InsightsRepository {
  dayRows: DayInsight[] = [];
  feedbackTotals: FeedbackInsight = {
    up: 0,
    down: 0,
    reasons: { wrong: 0, 'not-found': 0, other: 0 },
  };
  handoffCount = 0;
  candidates: UnansweredCandidate[] = [];
  readonly asked: { from: Temporal.Instant; to: Temporal.Instant; limit: number }[] = [];

  days() {
    return Promise.resolve(this.dayRows);
  }
  feedback() {
    return Promise.resolve(this.feedbackTotals);
  }
  handoffs() {
    return Promise.resolve(this.handoffCount);
  }
  unanswered(_market: MarketContext, from: Temporal.Instant, to: Temporal.Instant, limit: number) {
    this.asked.push({ from, to, limit });
    return Promise.resolve(this.candidates.slice(0, limit));
  }
}

// ---------------------------------------------------------------------------------------------
// The seller assistant's ports (phase 0).

/** The Market's seller settings in memory: insert-only versions. */
export class MemorySellerSettings implements SellerSettingsRepository {
  readonly rows: (SellerSettingsRecord & { market: string; offReason: string | null })[] = [];

  latest(market: MarketContext): Promise<SellerSettingsRecord | null> {
    const rows = this.rows.filter((row) => row.market === market.marketId);
    return Promise.resolve(rows.length === 0 ? null : rows[rows.length - 1]!);
  }
  append(
    market: MarketContext,
    record: Parameters<SellerSettingsRepository['append']>[1],
  ): Promise<boolean> {
    if (this.rows.some((row) => row.market === market.marketId && row.version === record.version)) {
      return Promise.resolve(false);
    }
    this.rows.push({ ...record, market: market.marketId });
    return Promise.resolve(true);
  }
  /** Puts settings in force as the next version (a spec's set-up). */
  put(market: MarketContext, settings: Partial<SellerAssistantSettings>): void {
    const version = this.rows.filter((row) => row.market === market.marketId).length + 1;
    this.rows.push({
      market: market.marketId,
      version,
      settings: { ...DEFAULT_SELLER_ASSISTANT_SETTINGS, ...settings },
      changedAt: Temporal.Instant.from('2026-12-01T00:00:00Z'),
      offReason: null,
    });
  }
}

/** A seller team's monthly messages and daily spend in memory. */
export class MemorySellerUsage implements SellerUsageRepository {
  readonly months = new Map<string, number>();
  readonly days = new Map<string, number>();

  messagesIn(market: MarketContext, sellerId: string, month: Temporal.PlainDate) {
    return Promise.resolve(
      this.months.get(`${market.marketId}|${sellerId}|${month.toString()}`) ?? 0,
    );
  }
  takeMessage(market: MarketContext, sellerId: string, month: Temporal.PlainDate, limit: number) {
    const key = `${market.marketId}|${sellerId}|${month.toString()}`;
    const used = this.months.get(key) ?? 0;
    if (used >= limit) return Promise.resolve(false);
    this.months.set(key, used + 1);
    return Promise.resolve(true);
  }
  spendOn(market: MarketContext, sellerId: string, day: Temporal.PlainDate) {
    return Promise.resolve(this.days.get(`${market.marketId}|${sellerId}|${day.toString()}`) ?? 0);
  }
  addSpend(market: MarketContext, sellerId: string, day: Temporal.PlainDate, microUsd: number) {
    const key = `${market.marketId}|${sellerId}|${day.toString()}`;
    if (microUsd > 0) this.days.set(key, (this.days.get(key) ?? 0) + microUsd);
    return Promise.resolve();
  }
}

/** The plan's answer: one grant for every seller, or none. */
export class FixedSellerEntitlements implements SellerAssistantEntitlements {
  grant: SellerAssistantGrant | null = null;
  readonly asked: CallContext[] = [];
  own(context: CallContext) {
    this.asked.push(context);
    return Promise.resolve(this.grant);
  }
}

/** A seller model that answers from a script and records each request and seller. */
export class FakeSellerRuntime implements SellerAssistantRuntime {
  state: RuntimeAvailability = 'on';
  readonly requests: { sellerId: string; request: ModelRequest; turnId: string }[] = [];
  readonly script: ModelAnswer[] = [];
  unitOfWork?: { readonly open: number };

  availability(): Promise<RuntimeAvailability> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('availability() called inside a unit of work'));
    }
    return Promise.resolve(this.state);
  }
  complete(
    _context: CallContext,
    sellerId: Id<'Seller'>,
    request: ModelRequest,
    _timeoutMs: number,
    turnId: string,
  ): Promise<ModelAnswer> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('complete() called inside a unit of work'));
    }
    this.requests.push({ sellerId, request: structuredClone(request), turnId });
    return Promise.resolve(this.script.shift() ?? answer({ text: 'How can I help?' }));
  }
}

/** The seller file runtime: records each file read and answers from a script. */
export class FakeSellerFileRuntime implements SellerFileRuntime {
  state: RuntimeAvailability = 'on';
  readonly requests: { sellerId: string; request: ModelRequest }[] = [];
  readonly script: ModelAnswer[] = [];
  unitOfWork?: { readonly open: number };

  availability(): Promise<RuntimeAvailability> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('availability() called inside a unit of work'));
    }
    return Promise.resolve(this.state);
  }
  read(_context: CallContext, sellerId: Id<'Seller'>, request: ModelRequest): Promise<ModelAnswer> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('read() called inside a unit of work'));
    }
    this.requests.push({ sellerId, request: structuredClone(request) });
    return Promise.resolve(this.script.shift() ?? answer({ text: '{"header":[],"rows":[]}' }));
  }
}

/** Seller tools that answer from a script and record each run with its context. */
export class FakeSellerTools implements SellerAssistantTools {
  readonly runs: { context: CallContext; request: SellerReadToolRequest }[] = [];
  answer: SellerToolOutcome = { forModel: '{"offers":[]}', isError: false };
  unitOfWork?: { readonly open: number };

  run(context: CallContext, request: SellerReadToolRequest): Promise<SellerToolOutcome> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('run() called inside a unit of work'));
    }
    this.runs.push({ context, request });
    return Promise.resolve(this.answer);
  }
}

/** The list photo reader (stage 3): its answers from a script, each request recorded. */
export class FakeListPhotoRuntime implements ListPhotoRuntime {
  state: RuntimeAvailability = 'on';
  readonly requests: ModelRequest[] = [];
  readonly script: ModelAnswer[] = [];
  unitOfWork?: { readonly open: number };

  availability(): Promise<RuntimeAvailability> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('availability() called inside a unit of work'));
    }
    return Promise.resolve(this.state);
  }
  read(_context: CallContext, request: ModelRequest): Promise<ModelAnswer> {
    if ((this.unitOfWork?.open ?? 0) > 0) {
      return Promise.reject(new Error('read() called inside a unit of work'));
    }
    this.requests.push(structuredClone(request));
    return Promise.resolve(this.script.shift() ?? answer({ text: '{"items":[]}' }));
  }
}

/** A preparer that answers a fixed JPEG (or a refusal) and records what it was given. */
export class FakeListPhotoPreparer implements ListPhotoPreparer {
  readonly given: Buffer[] = [];
  result: Result<Buffer, ListPhotoRefusal> = { ok: true, value: Buffer.from('prepared-jpeg') };
  prepare(bytes: Buffer): Promise<Result<Buffer, ListPhotoRefusal>> {
    this.given.push(bytes);
    return Promise.resolve(this.result);
  }
}

/**
 * The seller assistant's ports for a spec of the buyer assistant: settings at their defaults (off),
 * no usage, no plan, no model. Spread into the dependencies.
 */
export function noSellerAssistant() {
  return {
    sellerSettings: new MemorySellerSettings(),
    sellerUsage: new MemorySellerUsage(),
    sellerEntitlements: new FixedSellerEntitlements(),
    sellerRuntime: new FakeSellerRuntime(),
    sellerFileRuntime: new FakeSellerFileRuntime(),
    listPhotoRuntime: new FakeListPhotoRuntime(),
    listPhotoPreparer: new FakeListPhotoPreparer(),
    sellerTools: new FakeSellerTools(),
    changeSets: new MemoryChangeSets(),
    changeSetAccess: new FixedChangeSetAccess(),
    priceLists: new FakePriceListSource(),
    sellerToday: new FakeSellerTodaySource(),
  };
}

// ---------------------------------------------------------------------------------------------
// The price list reader's source (phase 1, PR 5): the table, matches and currency are set by a spec.

/** The Today card's source (phase 3): the facts, or a failure, are set by a spec. */
export class FakeSellerTodaySource implements SellerTodaySource {
  readonly calls: CallContext[] = [];
  result: Awaited<ReturnType<SellerTodaySource['facts']>> = {
    ok: true,
    value: {
      offers: { drafts: 5, inReview: 3, changesNeeded: 1, badgePaused: 2, capped: false },
      stock: { low: 4, out: 12, capped: false },
    },
  };

  facts(context: CallContext): ReturnType<SellerTodaySource['facts']> {
    this.calls.push(context);
    return Promise.resolve(this.result);
  }
}

export class FakePriceListSource implements PriceListSource {
  table: Result<PriceListTable, { readonly code: string }> = {
    ok: false,
    error: { code: 'file.unreadable' },
  };
  barcodes = new Map<string, PriceListBarcodeMatch>();
  names = new Map<string, PriceListNameMatch>();
  skus = new Map<string, PriceListSkuMatch>();
  /** Set by the spec from the Market's configuration. */
  currency = '';
  failing: PriceListSourceFailure | null = null;
  readonly calls: { kind: string; value: unknown }[] = [];

  readTable(bytes: Uint8Array, maxRows: number) {
    this.calls.push({ kind: 'readTable', value: { bytes: bytes.length, maxRows } });
    return Promise.resolve(this.table);
  }
  matchProducts(
    _context: CallContext,
    query: { readonly barcodes: readonly string[]; readonly names: readonly string[] },
  ) {
    this.calls.push({ kind: 'matchProducts', value: query });
    if (this.failing !== null) return Promise.resolve({ ok: false as const, error: this.failing });
    return Promise.resolve({
      ok: true as const,
      value: {
        barcodes: query.barcodes.map(
          (input): PriceListBarcodeMatch =>
            this.barcodes.get(input) ?? { input, status: 'not-found', product: null },
        ),
        names: query.names.map(
          (input): PriceListNameMatch =>
            this.names.get(input) ?? { input, candidates: [], total: 0, notice: null },
        ),
      },
    });
  }
  matchOwnSkus(_context: CallContext, skus: readonly string[]) {
    this.calls.push({ kind: 'matchOwnSkus', value: skus });
    if (this.failing !== null) return Promise.resolve({ ok: false as const, error: this.failing });
    return Promise.resolve({
      ok: true as const,
      value: skus.flatMap((sku) => {
        const hit = this.skus.get(sku.toLowerCase());
        return hit === undefined ? [] : [hit];
      }),
    });
  }
  /** The own Offers a bulk edit selects, in order, whatever the search (a spec sets them). */
  selected: string[] = [];
  selectOwnOffers(
    _context: CallContext,
    query: { readonly text: string | null; readonly status: string | null },
    max: number,
  ) {
    this.calls.push({ kind: 'selectOwnOffers', value: { ...query, max } });
    if (this.failing !== null) return Promise.resolve({ ok: false as const, error: this.failing });
    return Promise.resolve({
      ok: true as const,
      value: { offerIds: this.selected.slice(0, max), total: this.selected.length },
    });
  }
  /** The own Offers' values a spec sets, by Offer id; an Offer not set is "not the seller's". */
  values = new Map<string, OwnOfferValues>();
  ownOfferValues(_context: CallContext, offerIds: readonly string[]) {
    this.calls.push({ kind: 'ownOfferValues', value: offerIds });
    if (this.failing !== null) return Promise.resolve({ ok: false as const, error: this.failing });
    return Promise.resolve({
      ok: true as const,
      value: offerIds.flatMap((id) => {
        const hit = this.values.get(id);
        return hit === undefined ? [] : [hit];
      }),
    });
  }
  currencyOf() {
    return this.currency;
  }
}

// ---------------------------------------------------------------------------------------------
// The ChangeSet engine's ports (phase 1).

/** Change sets in memory, with the same holder filter and single use as the table. */
export class MemoryChangeSets implements ChangeSetRepository {
  readonly sets: (StoredChangeSet & { market: string; discardedAt: Temporal.Instant | null })[] =
    [];

  private open(market: MarketContext, holder: ChangeSetHolder, id: string, now: Temporal.Instant) {
    return this.sets.find(
      (set) =>
        set.market === market.marketId &&
        set.id === id &&
        set.owner.sellerId === holder.sellerId &&
        set.owner.accountId === holder.accountId &&
        set.discardedAt === null &&
        Temporal.Instant.compare(set.expiresAt, now) > 0,
    );
  }
  liveCount(market: MarketContext, sellerId: string, now: Temporal.Instant) {
    return Promise.resolve(
      this.sets.filter(
        (set) =>
          set.market === market.marketId &&
          set.owner.sellerId === sellerId &&
          set.discardedAt === null &&
          Temporal.Instant.compare(set.expiresAt, now) > 0,
      ).length,
    );
  }
  insert(market: MarketContext, changeSet: ChangeSet) {
    this.sets.push({
      ...changeSet,
      market: market.marketId,
      discarded: false,
      discardedAt: null,
      usedRows: [],
    });
    return Promise.resolve();
  }
  find(market: MarketContext, holder: ChangeSetHolder, id: string) {
    const set = this.sets.find(
      (candidate) =>
        candidate.market === market.marketId &&
        candidate.id === id &&
        candidate.owner.sellerId === holder.sellerId &&
        candidate.owner.accountId === holder.accountId,
    );
    return Promise.resolve(
      set === undefined ? null : { ...set, discarded: set.discardedAt !== null },
    );
  }
  discard(market: MarketContext, holder: ChangeSetHolder, id: string, now: Temporal.Instant) {
    const set = this.open(market, holder, id, now);
    if (set === undefined) return Promise.resolve(false);
    set.discardedAt = now;
    return Promise.resolve(true);
  }
  useRow(
    market: MarketContext,
    holder: ChangeSetHolder,
    id: string,
    key: string,
    now: Temporal.Instant,
  ) {
    const set = this.open(market, holder, id, now);
    const row = set?.rows.find((candidate) => targetKey(candidate.target) === key);
    if (set === undefined || row === undefined || set.usedRows.includes(row.rowNo)) {
      return Promise.resolve(null);
    }
    (set as unknown as { usedRows: number[] }).usedRows = [...set.usedRows, row.rowNo];
    return Promise.resolve(row);
  }
  purgeExpired(market: MarketContext, before: Temporal.Instant, limit: number) {
    const expired = this.sets
      .filter(
        (set) =>
          set.market === market.marketId && Temporal.Instant.compare(set.expiresAt, before) < 0,
      )
      .slice(0, limit);
    for (const set of expired) this.sets.splice(this.sets.indexOf(set), 1);
    return Promise.resolve(expired.length);
  }
}

/** The caller's change-set rights: a fixed set (every right by default). */
export class FixedChangeSetAccess implements ChangeSetAccess {
  held = new Set<ChangeSetRight>(['price', 'stock', 'draft']);
  rights() {
    return Promise.resolve(this.held as ReadonlySet<ChangeSetRight>);
  }
}
