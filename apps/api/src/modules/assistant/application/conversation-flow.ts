import { createHash, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, holdsBlockedTerm, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { ModelBlock, ModelMessage } from '../../../platform/ai/model-provider';
import { DEFAULT_ASSISTANT_SETTINGS, inRollout } from '../domain/assistant-settings';
import type { AssistantSettings } from '../domain/assistant-settings';
import {
  cardRefOf,
  storedNotices,
  type AssistantCard,
  type AssistantNotice,
} from '../domain/cards';
import {
  HISTORY_MESSAGES,
  MAX_CARDS_PER_TURN,
  MAX_MODEL_ROUNDS,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_CALLS_PER_ROUND,
  MAX_TURNS,
  MODEL_TIMEOUT_MS,
  parseConversationId,
  parseMessageText,
  retentionDaysOf,
  TURN_BUDGET_MS,
  type FieldError,
} from '../domain/conversation';
import { AssistantSpendCapReached } from '../domain/events';
import { instructionsFor } from '../domain/instructions';
import { maskPersonalData } from '../domain/personal-data';
import { guardReply } from '../domain/reply-guard';
import { budgetIsBuyersOwn, linesAreBuyersOwn } from '../domain/plan-basket';
import { parseToolCall, serviceOffered, toolDeclarationsFor } from '../domain/tools';
import type { AssistantDependencies } from './assistant-dependencies';
import type {
  ConversationOwner,
  ConversationRecord,
  StoredMessage,
} from './ports/conversation.repository';

/** Who is chatting: a signed-in customer (from the session) or a guest (the assistant's cookie). */
export type ChatCaller =
  | { readonly kind: 'customer'; readonly accountId: Id<'Account'> }
  | { readonly kind: 'guest'; readonly token: string | null; readonly origin: string | null };

export interface SendMessageInput {
  readonly conversationId: unknown;
  readonly text: unknown;
  /** The widget's random visitor key, for a percentage rollout (a rollout aid, not a control). */
  readonly visitor: unknown;
  /** The internal preview token the browser sent, if any (untrusted; verified by the port). */
  readonly preview?: unknown;
}

/** What the buyer is sent, in this order: cards, then the checked sentences, then notices. */
export interface AssistantReply {
  readonly conversationId: string;
  readonly cards: readonly AssistantCard[];
  readonly sentences: readonly string[];
  readonly notices: readonly AssistantNotice[];
  /** A guest's new token, to be set as the assistant cookie; null when nothing changes. */
  readonly guestToken: string | null;
}

export type SendMessageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldError[] }
  /** Off, not configured, or this visitor is not in the rollout (Market settings, R8). */
  | { readonly code: 'assistant.off' }
  /** The Market allows signed-in customers only. */
  | { readonly code: 'assistant.sign-in-required' }
  /** A spend cap is reached: off until the next day or month (plan section 8). */
  | { readonly code: 'assistant.paused' }
  /** No conversation with this id belongs to the caller in this Market. */
  | { readonly code: 'assistant.conversation-not-found' }
  /** The conversation has its 30 buyer messages; the widget starts a new one. */
  | { readonly code: 'assistant.conversation-full' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  /** The limiter or the store could not be read: fail closed. */
  | { readonly code: 'assistant.unavailable' };

const logger = new Logger('AssistantConversation');

/** Fixed namespace of the spend-day aggregate id; never change it (consumers key on the id). */
const SPEND_DAY_NAMESPACE = 'assistant.spend-day.v1';

/** The one aggregate id of a Market's spend on one of its days: a UUID v7 shape from a hash. */
/**
 * Asks the gateway whether one of the chat's own caps is full now (outside any unit: it reads in
 * units of its own) and, when one is, records the Market day's "cap reached" once and writes the
 * admins' event in the same unit (at most one a Market day: `markAutoOff` answers true once).
 * Answers the cap recorded by this call, or null. A failed read records nothing (logged): the cap
 * itself still holds at the gateway's reservation.
 */
async function recordCapReached(
  deps: AssistantDependencies,
  context: CallContext,
  today: Temporal.PlainDate,
  now: Temporal.Instant,
): Promise<'daily' | 'monthly' | null> {
  const { market } = context;
  let cap: 'daily' | 'monthly' | null;
  try {
    cap = await deps.spend.capReached(context);
  } catch {
    logger.warn({
      msg: 'assistant.spend-cap.read-failed',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return null;
  }
  if (cap === null) return null;
  const reached = cap;
  const recorded = await deps.unitOfWork.run<boolean, never>(market, async () => {
    if (!(await deps.spend.markAutoOff(market, today, reached, now))) return ok(false);
    await deps.outbox.append(context, [
      AssistantSpendCapReached.record({
        aggregateId: spendDayAggregateId(market, today),
        aggregateVersion: 1,
        occurredAt: now,
        payload: { cap: reached },
      }),
    ]);
    return ok(true);
  });
  return recorded.ok && recorded.value ? reached : null;
}

export function spendDayAggregateId(market: MarketContext, day: Temporal.PlainDate): Id {
  const bytes = createHash('sha256')
    .update(`${SPEND_DAY_NAMESPACE}:${market.marketId}:${day.toString()}`)
    .digest()
    .subarray(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x70;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as Id;
}

const VISITOR_KEY = /^[A-Za-z0-9_-]{16,64}$/;

const ownerOf = (caller: ChatCaller, guestHash: string | null): ConversationOwner =>
  caller.kind === 'customer'
    ? { kind: 'account', accountId: caller.accountId }
    : { kind: 'guest', tokenHash: guestHash! };

export const sameOwner = (a: ConversationOwner, b: ConversationOwner): boolean => {
  switch (a.kind) {
    case 'account':
      return b.kind === 'account' && a.accountId === b.accountId;
    case 'guest':
      return b.kind === 'guest' && a.tokenHash === b.tokenHash;
    case 'seller-user':
      return b.kind === 'seller-user' && a.accountId === b.accountId && a.sellerId === b.sellerId;
  }
};

/**
 * The message limits of plan section 8: per guest token and per origin, or per account. null
 * when a guest has no client origin to count: refused, never one shared bucket.
 */
function limitSubjects(
  context: CallContext,
  caller: ChatCaller,
  guestHash: string | null,
): string[] | null {
  const market = context.market.marketId;
  if (caller.kind === 'customer') return [`account:${market}:${caller.accountId}`];
  if (caller.origin === null) return null;
  const subjects = [`origin:${market}:${caller.origin}`];
  if (guestHash !== null) subjects.push(`guest:${market}:${guestHash}`);
  return subjects;
}

async function checkLimits(
  deps: AssistantDependencies,
  subjects: readonly string[],
  limit: number,
): Promise<SendMessageFailure | null> {
  let retryAfterSeconds = 0;
  try {
    for (const subject of subjects) {
      const counted = await deps.limits.count(subject);
      if (counted.count > limit)
        retryAfterSeconds = Math.max(retryAfterSeconds, counted.retryAfterSeconds);
    }
  } catch {
    return { code: 'assistant.unavailable' };
  }
  return retryAfterSeconds > 0 ? { code: 'request.throttled', retryAfterSeconds } : null;
}

interface Turn {
  readonly cards: AssistantCard[];
  readonly notices: Set<AssistantNotice>;
  /** A product search of this turn found nothing. */
  emptySearch: boolean;
  text: string;
  costMicroUsd: number;
  inputTokens: number;
  outputTokens: number;
}

/**
 * The model loop of one buyer turn, outside any unit of work (ADR-0019 decision 6): the model
 * answers or asks for the READ tools of the Market's scope, the server runs them with the buyer's own `CallContext` and
 * shows their cards, for at most four calls and 25 seconds. A failed or slow provider ends the
 * turn with the `unavailable` notice and the support card; a refusal with `refused`.
 */
/**
 * Whether the buyer typed this order reference as a whole token: "AB-12" is not in "XAB-123"
 * (Hassan, PR 2070). Letters, digits and dashes are token characters.
 */
function typedReference(line: string, reference: string): boolean {
  const upper = line.toUpperCase();
  for (let at = upper.indexOf(reference); at !== -1; at = upper.indexOf(reference, at + 1)) {
    const before = upper[at - 1] ?? ' ';
    const after = upper[at + reference.length] ?? ' ';
    if (!/[A-Z0-9-]/.test(before) && !/[A-Z0-9-]/.test(after)) return true;
  }
  return false;
}

async function runModel(
  deps: AssistantDependencies,
  context: CallContext,
  settings: AssistantSettings,
  history: readonly StoredMessage[],
  text: string,
  turnId: string,
): Promise<Turn> {
  const turn: Turn = {
    cards: [],
    notices: new Set(),
    emptySearch: false,
    text: '',
    costMicroUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
  };
  const messages: ModelMessage[] = [
    ...history.map((message): ModelMessage => ({
      role: message.role === 'buyer' ? 'user' : 'assistant',
      blocks: [{ type: 'text', text: message.text }],
    })),
    { role: 'user', blocks: [{ type: 'text', text }] },
  ];
  const started = deps.clock.now();
  const supportCard = async () => {
    const outcome = await deps.tools.run(context, { tool: 'support_contact' });
    turn.cards.push(...outcome.cards);
  };
  // Tool cards stop one short of the cap, so the support card always fits (Hassan, H1).
  const showCards = (cards: readonly AssistantCard[]) => {
    turn.cards.push(...cards.slice(0, Math.max(0, MAX_CARDS_PER_TURN - 1 - turn.cards.length)));
  };

  // What the buyer wrote in this conversation, masked: a basket line must be made of these words.
  const buyerTexts = [
    ...history.filter((message) => message.role === 'buyer').map((message) => message.text),
    text,
  ];
  // One plan per turn: it is 40 searches (cost and load), and the prompt asks for one.
  let planned = false;

  for (let round = 0; round < MAX_MODEL_ROUNDS; round++) {
    const spent = started.until(deps.clock.now()).total({ unit: 'milliseconds' });
    const left = TURN_BUDGET_MS - spent;
    if (left <= 0) {
      turn.notices.add('unavailable');
      break;
    }
    const answer = await deps.runtime.complete(
      context,
      {
        system: instructionsFor(settings.replyLanguage, settings.scope, settings),
        messages,
        tools: toolDeclarationsFor(
          settings.scope,
          settings.basketProposals,
          settings.basketProposals && settings.dietBasket,
          settings.economicBasket,
          settings,
        ),
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
      Math.min(MODEL_TIMEOUT_MS, left),
      turnId,
    );
    if (!answer.ok) {
      turn.costMicroUsd += answer.costMicroUsd;
      turn.notices.add('unavailable');
      await supportCard();
      return turn;
    }
    turn.costMicroUsd += answer.costMicroUsd;
    turn.inputTokens += answer.turn.usage.inputTokens;
    turn.outputTokens += answer.turn.usage.outputTokens;
    turn.text = answer.turn.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n');
    if (answer.turn.stop === 'refusal') {
      turn.text = '';
      turn.notices.add('refused');
      await supportCard();
      return turn;
    }
    const calls = answer.turn.blocks.filter(
      (block): block is Extract<ModelBlock, { type: 'tool-call' }> => block.type === 'tool-call',
    );
    if (answer.turn.stop !== 'tool-use' || calls.length === 0) return turn;

    // Run each requested tool; the model reads the results as data in its next call.
    const results: ModelBlock[] = [];
    for (const [index, call] of calls.entries()) {
      const parsed =
        index < MAX_TOOL_CALLS_PER_ROUND
          ? parseToolCall(call.name, call.input, settings.scope)
          : null;
      // Without the "Economic basket" switch a plan is always a best match, whatever the model
      // sent (stage 2); with it, a budget counts only when the buyer wrote that number.
      const request =
        parsed?.tool === 'plan_basket' && !settings.economicBasket
          ? { ...parsed, goal: undefined, budget: undefined }
          : parsed;
      // A tool the Market's settings do not offer is refused even if the model asks for it.
      const refusedPlan =
        request?.tool === 'plan_basket' &&
        (!settings.basketProposals ||
          planned ||
          !linesAreBuyersOwn(request.items, buyerTexts) ||
          (request.budget != null && !budgetIsBuyersOwn(request.budget, buyerTexts)) ||
          // A diet only while the Market's "Diet and allergy basket" switch is on (stage 5).
          (request.diet !== null && !settings.dietBasket));
      if (request?.tool === 'plan_basket' && !refusedPlan) planned = true;
      // A buyer service whose admin switch is off (stage 4) is refused the same way.
      // An order reference must be one the buyer wrote, never one from a tool result (S4-2).
      const refusedService =
        request !== null &&
        (!serviceOffered(request.tool, settings) ||
          (request.tool === 'order_status' &&
            request.reference !== null &&
            !buyerTexts.some((line) => typedReference(line, request.reference!))));
      if (request === null || refusedPlan || refusedService) {
        results.push({
          type: 'tool-result',
          callId: call.id,
          content: '{"error":"refused"}',
          isError: true,
        });
        continue;
      }
      const outcome = await deps.tools.run(
        context,
        // The switch is the Market's, never the model's: the parser always leaves it off.
        request.tool === 'plan_basket'
          ? { ...request, dietBasket: settings.basketProposals && settings.dietBasket }
          : request,
      );
      showCards(outcome.cards);
      for (const notice of outcome.notices) turn.notices.add(notice);
      if (outcome.noResults === true) turn.emptySearch = true;
      results.push({
        type: 'tool-result',
        callId: call.id,
        content: outcome.forModel,
        isError: outcome.isError,
      });
    }
    messages.push({ role: 'assistant', blocks: answer.turn.blocks });
    messages.push({ role: 'user', blocks: results });
  }
  return turn;
}

/**
 * One buyer message to the assistant and its checked answer (plan sections 2 to 5 and 8; package
 * 4). In order:
 * 1. Input checks; the guest's token from the assistant cookie (a new one if none).
 * 2. A read-only unit: the Market's settings (off, not configured, or out of the rollout:
 *    `assistant.off`; customers only: `assistant.sign-in-required`), the spend against its
 *    caps (`assistant.paused`) and the conversation (owner, turns).
 * 3. The message limits (per guest token and origin, or per account), outside the unit.
 * 4. The model loop, outside any unit, on the masked text and the stored history.
 * 5. The reply guard: no price, stock, delivery or certification claim, inert text only.
 * 6. One read-write unit: the conversation (created on its first message), the turn, the spend,
 *    and the auto-off record when this turn reached a cap; then another for the masked buyer
 *    text and the reply (encrypted, only when the retention keeps text).
 */
export async function sendMessage(
  deps: AssistantDependencies,
  context: CallContext,
  caller: ChatCaller,
  input: SendMessageInput,
): Promise<Result<AssistantReply, SendMessageFailure>> {
  const fields: FieldError[] = [];
  const id = parseConversationId(input?.conversationId);
  if (!id.ok) fields.push(id.error);
  const text = parseMessageText(input?.text);
  if (!text.ok) fields.push(text.error);
  if (!id.ok || !text.ok) return err({ code: 'validation.failed', fields });
  const conversationId = id.value;
  const visitorKey =
    typeof input.visitor === 'string' && VISITOR_KEY.test(input.visitor) ? input.visitor : null;
  const preview =
    input.preview !== undefined &&
    deps.previewTokens.verify(context.market, input.preview, deps.clock.now());

  // A guest without a usable token gets a new one; it can only start a new conversation.
  let guestHash: string | null = null;
  let issuedToken: string | null = null;
  if (caller.kind === 'guest') {
    guestHash = caller.token === null ? null : deps.guestTokens.hashOf(caller.token);
    if (guestHash === null) {
      const issued = deps.guestTokens.issue();
      guestHash = issued.hash;
      issuedToken = issued.token;
    }
  }
  const owner = ownerOf(caller, guestHash);
  const { market } = context;
  const today = deps.calendar.dayOf(market, deps.clock.now());

  type Loaded = {
    settings: AssistantSettings;
    conversation: ConversationRecord | null;
    history: readonly StoredMessage[];
  };
  const loaded = await deps.unitOfWork.run<Loaded, SendMessageFailure>(
    market,
    async () => {
      const latest = await deps.settings.latest(market);
      const settings = latest?.settings ?? DEFAULT_ASSISTANT_SETTINGS;
      // The gateway's own status (kill switch, route, its budget caps, the chat's day and month
      // caps since G4d2) is asked after this unit: it reads the budget in a unit of its own (AI
      // Gateway G2, Mohammad's entry condition).
      const on = settings.enabled && inRollout(settings, market.marketId, visitorKey, preview);
      if (!on) return err({ code: 'assistant.off' });
      if (caller.kind === 'guest' && settings.users === 'customers-only') {
        return err({ code: 'assistant.sign-in-required' });
      }
      const conversation = await deps.conversations.find(market, conversationId);
      // A deleted or purged conversation's id is spent: refused before any model call, so a
      // re-sent id never costs what the caps cannot count (Hassan, PR 947).
      if (conversation === null && (await deps.conversations.spent(market, conversationId))) {
        return err({ code: 'assistant.conversation-not-found' });
      }
      if (conversation !== null) {
        if (!sameOwner(conversation.owner, owner)) {
          return err({ code: 'assistant.conversation-not-found' });
        }
        if (conversation.turns >= MAX_TURNS) return err({ code: 'assistant.conversation-full' });
      }
      const history =
        conversation === null || conversation.retentionDays === 0
          ? []
          : await deps.conversations.history(market, conversationId, HISTORY_MESSAGES);
      return ok({ settings, conversation, history });
    },
    { readOnly: true },
  );
  if (!loaded.ok) return loaded;
  const { settings, conversation, history } = loaded.value;
  // A full cap is the gateway's cap answer: the assistant is paused for the rest of the day or
  // month (AI Gateway G4d2; the caps are the gateway's, `ai-cap-buyer-chat-day` and `-month`).
  const availability = await deps.runtime.availability(context);
  if (availability === 'over-budget') return err({ code: 'assistant.paused' });
  if (availability !== 'on') return err({ code: 'assistant.off' });

  const limit =
    caller.kind === 'customer' ? settings.customerMessageLimit : settings.guestMessageLimit;
  const subjects = limitSubjects(context, caller, issuedToken === null ? guestHash : null);
  if (subjects === null) return err({ code: 'assistant.unavailable' });
  const throttled = await checkLimits(deps, subjects, limit);
  if (throttled !== null) return err(throttled);

  // A buyer message with a word the Market blocks for the assistant never reaches the model (owner
  // decision Q3): the fixed polite reply, nothing stored and no spend. It has counted against the
  // message limits above, so it cannot be repeated without bound. The text is never logged.
  const blockedTerms = deps.blockedWords.termsFor(market);
  if (blockedTerms.length > 0 && holdsBlockedTerm(text.value, blockedTerms)) {
    return ok({
      conversationId,
      cards: [],
      sentences: [],
      notices: ['blocked-word'],
      guestToken: issuedToken,
    });
  }

  const masked = maskPersonalData(text.value);
  // A random id per buyer message (design section 5): the gateway allows the capability's
  // rounds per turn id.
  const turnId = randomUUID();
  const turn = await runModel(deps, context, settings, history, masked, turnId);
  const guarded = guardReply(turn.text, blockedTerms);
  for (const notice of guarded.notices) turn.notices.add(notice);
  const replyText = guarded.sentences.join(' ');

  const now = deps.clock.now();
  const retentionDays =
    conversation?.retentionDays ??
    retentionDaysOf(settings.retention, caller.kind === 'customer' ? 'customer' : 'guest');
  // First unit: the turn and its new conversation, of a size the buyer cannot grow (Hassan, H1);
  // the gateway settled what the model cost inside `run`. The text is stored in a second unit.
  const written = await deps.unitOfWork.run<{ counted: boolean }, never>(market, async () => {
    let counted = true;
    if (conversation === null) {
      counted = await deps.conversations.create(market, {
        id: conversationId,
        owner,
        turns: 0,
        retentionDays,
        startedAt: now,
      });
    }
    counted =
      counted &&
      (await deps.conversations.countTurn(market, conversationId, conversation?.turns ?? 0, now));
    await deps.spend.add(market, today, {
      microUsd: turn.costMicroUsd,
      inputTokens: turn.inputTokens,
      outputTokens: turn.outputTokens,
      conversations: conversation === null && counted ? 1 : 0,
    });
    return ok({ counted });
  });
  // The gateway's cap answer after the turn (G4d2): a cap of the chat this turn filled switches
  // it off, recorded once a Market day with the admins' bell notice.
  const autoOff = written.ok ? await recordCapReached(deps, context, today, now) : null;
  // A turn another request took first is answered but not stored (the cap still holds).
  if (written.ok && written.value.counted && retentionDays > 0) {
    await deps.unitOfWork.run<null, never>(market, async () => {
      await deps.conversations.append(market, conversationId, {
        role: 'buyer',
        text: masked,
        cards: [],
        at: now,
      });
      await deps.conversations.append(market, conversationId, {
        role: 'assistant',
        text: replyText,
        cards: turn.cards.map(cardRefOf),
        at: now,
        notices: storedNotices(turn.notices),
        emptySearch: turn.emptySearch,
      });
      return ok(null);
    });
  }
  if (autoOff !== null) {
    // The settings screen shows the last auto-off and the admins get a bell notice (the event
    // recordCapReached wrote); this line is the operator's alert.
    logger.warn({
      msg: 'assistant.spend-cap.reached',
      marketId: market.marketId,
      cap: autoOff,
      correlationId: context.correlationId,
    });
  }

  return ok({
    conversationId,
    cards: turn.cards,
    sentences: guarded.sentences,
    notices: [...turn.notices],
    guestToken: issuedToken,
  });
}
