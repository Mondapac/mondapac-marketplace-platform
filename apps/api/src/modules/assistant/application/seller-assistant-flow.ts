import { randomUUID } from 'node:crypto';
import { err, holdsBlockedTerm, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type StepUpRefusal } from '../../../platform/authz';
import type { ChangeScope, LastChanged } from '../../../platform/audit/change-trail';
import type { ModelBlock, ModelMessage } from '../../../platform/ai/model-provider';
import { ASSISTANT_SELLER_SETTINGS_STEP_UP } from '../contracts/step-up';
import { AssistantSellerSettingsChanged } from '../domain/audit';
import type { AssistantNotice } from '../domain/cards';
import {
  HISTORY_MESSAGES,
  MAX_MODEL_ROUNDS,
  MAX_OUTPUT_TOKENS,
  MAX_TOOL_CALLS_PER_ROUND,
  MAX_TURNS,
  MODEL_TIMEOUT_MS,
  parseConversationId,
  parseMessageText,
  TURN_BUDGET_MS,
  type FieldError,
} from '../domain/conversation';
import { maskPersonalData } from '../domain/personal-data';
import { guardReply } from '../domain/reply-guard';
import {
  parseOffReason,
  parseSellerAssistantSettings,
  sameSellerSettings,
  sellerRetentionDays,
  type SellerAssistantSettings,
  type SellerFieldError,
} from '../domain/seller-assistant-settings';
import { SELLER_INSTRUCTIONS } from '../domain/seller-instructions';
import { parseSellerToolCall, sellerToolDeclarations } from '../domain/seller-tools';
import { proposeOfferChanges, type BulkEditCard, type BulkEditConfirmCard } from './bulk-edit-flow';
import { currentSellerSettings, featuresOf, isActingAs, sellerCallerOf } from './seller-caller';

export {
  currentSellerSettings,
  featuresOf,
  isActingAs,
  sellerCallerOf,
  type SellerCaller,
} from './seller-caller';
import type { AssistantDependencies } from './assistant-dependencies';
import { sameOwner } from './conversation-flow';
import type {
  ConversationOwner,
  FoundConversation,
  StoredMessage,
} from './ports/conversation.repository';

// The seller assistant, build phase 0 (seller assistant design sections 8, 10, 12 and 13): whether
// the panel offers it to this seller user now and how much of the month is left, one message and
// its checked answer, and the Market's settings for a senior admin. "The assistant fills, the
// seller saves": nothing here changes a product, an Offer or a price, and the model has no tool
// that could (its tools only read the seller's own Offers, PR 2b). Access is checked on every
// request on the server, in
// this order: the seller session and the permission (the use case's gate), no acting-as session
// (R3), the Market's switch, the seller's plan (`assistant.seller`, through memberships), the
// gateway (the seller's own AI switch, the capability switch, the route and the budget caps), the
// user's message rate, the seller's daily spend cap and the team's monthly messages.

/** What the seller panel's Assistant button and panel show. */
export type SellerAssistantState =
  /** Offered: the panel opens and takes messages. */
  | 'available'
  /** The team used the month's messages: the panel opens, refuses new messages, links plans. */
  | 'limit-reached'
  /** The seller's spend cap for today, or an AI budget cap, is full: back tomorrow. */
  | 'paused'
  /** The seller's plan has no assistant: the button reads "Available on Pro" and links plans. */
  | 'not-in-plan'
  /** Not offered here: the Market's switch, the seller's AI switch, a Login-as-Seller session. */
  | 'off';

export interface SellerAssistantUsage {
  readonly messagesUsed: number;
  readonly messagesPerMonth: number;
  /** The first day of the next month of the Market's calendar (ISO date): when the count resets. */
  readonly resetsOn: string;
}

export interface SellerAssistantView {
  readonly state: SellerAssistantState;
  /** The month's messages; null unless the seller's plan has the assistant and it is offered. */
  readonly usage: SellerAssistantUsage | null;
  /** The features both the plan and the Market offer (registry order); empty when not offered. */
  readonly features: readonly string[];
  /** Days a new conversation keeps its text (0 or 30); null when not offered. */
  readonly retentionDays: number | null;
}

export type SellerAssistantFailure =
  | { readonly code: 'access.denied' }
  /** A Login-as-Seller session: no AI there (ADR-0019 R3). */
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldError[] }
  | { readonly code: 'assistant.off' }
  | { readonly code: 'assistant.not-in-plan' }
  /** The month's messages of the seller's team are used up (the plan's number). */
  | { readonly code: 'assistant.limit-reached' }
  /** Today's spend cap of the seller or an AI budget cap is full. */
  | { readonly code: 'assistant.paused' }
  | { readonly code: 'assistant.conversation-not-found' }
  | { readonly code: 'assistant.conversation-full' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'assistant.unavailable' };

export interface SellerMessageInput {
  readonly conversationId: unknown;
  readonly text: unknown;
}

/** One checked answer: the sentences that passed the reply guard, then fixed notices. */
export interface SellerAssistantReply {
  readonly conversationId: string;
  readonly sentences: readonly string[];
  readonly notices: readonly AssistantNotice[];
  readonly usage: SellerAssistantUsage;
  /**
   * The bulk edit this turn prepared (phase 2): its change set id, the Offers list search and
   * counts, for the panel's "Review in Offers" card; null when none. Never a value.
   */
  readonly changeSet: BulkEditCard | null;
  /**
   * A bulk edit of more than 200 Offers this turn did NOT prepare: the panel asks the seller
   * ("This changes 350 offers. Continue?") and their Continue sends it to the bulk-edits route.
   */
  readonly confirmBulkEdit: BulkEditConfirmCard | null;
}

/** The first day of the Market month of `day`, and of the next month. */
function monthOf(day: Temporal.PlainDate): {
  start: Temporal.PlainDate;
  next: Temporal.PlainDate;
} {
  const start = day.with({ day: 1 });
  return { start, next: start.add({ months: 1 }) };
}

const OFF: SellerAssistantView = Object.freeze({
  state: 'off',
  usage: null,
  features: Object.freeze([]),
  retentionDays: null,
});

/**
 * Whether the panel offers the assistant to this seller user now, and the month's messages. Never
 * a model call. Any read that fails answers `off` (R8: the panel works as before).
 */
export async function viewSellerAssistant(
  deps: AssistantDependencies,
  context: CallContext,
): Promise<Result<SellerAssistantView, SellerAssistantFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return ok(OFF);
  const { market } = context;
  const settingsRead = await deps.unitOfWork.run<SellerAssistantSettings, never>(
    market,
    async () => ok((await currentSellerSettings(deps, market)).settings),
    { readOnly: true },
  );
  if (!settingsRead.ok || !settingsRead.value.enabled) return ok(OFF);
  const settings = settingsRead.value;
  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return ok({ ...OFF, state: 'not-in-plan' });
  // Outside any unit: the gateway reads its settings and budget in units of its own.
  const availability = await deps.sellerRuntime.availability(context, caller.sellerId);
  if (availability === 'off') return ok(OFF);

  const today = deps.calendar.dayOf(market, deps.clock.now());
  const { start, next } = monthOf(today);
  const counts = await deps.unitOfWork.run<{ messages: number; spend: number }, never>(
    market,
    async () =>
      ok({
        messages: await deps.sellerUsage.messagesIn(market, caller.sellerId, start),
        spend: await deps.sellerUsage.spendOn(market, caller.sellerId, today),
      }),
    { readOnly: true },
  );
  if (!counts.ok) return ok(OFF);
  const usage: SellerAssistantUsage = {
    messagesUsed: Math.min(counts.value.messages, grant.messagesPerMonth),
    messagesPerMonth: grant.messagesPerMonth,
    resetsOn: next.toString(),
  };
  const state: SellerAssistantState =
    counts.value.messages >= grant.messagesPerMonth
      ? 'limit-reached'
      : availability === 'over-budget' || counts.value.spend >= grant.dailySpendCapMicroUsd
        ? 'paused'
        : 'available';
  return ok({
    state,
    usage,
    features: featuresOf(settings, grant),
    retentionDays: sellerRetentionDays(settings.retention),
  });
}

async function checkRate(
  deps: AssistantDependencies,
  subject: string,
  limit: number,
): Promise<SellerAssistantFailure | null> {
  try {
    const counted = await deps.limits.count(subject);
    return counted.count > limit
      ? { code: 'request.throttled', retryAfterSeconds: counted.retryAfterSeconds }
      : null;
  } catch {
    // A counter that cannot be read fails closed.
    return { code: 'assistant.unavailable' };
  }
}

interface SellerTurn {
  text: string;
  costMicroUsd: number;
  readonly notices: Set<AssistantNotice>;
  /** The bulk edit of this turn (at most one change set a turn). */
  changeSet: BulkEditCard | null;
  /** A large bulk edit the seller confirms in the panel (its Continue button). */
  confirm: BulkEditConfirmCard | null;
  /** The bulk edit tool ran this turn (it runs once a turn). */
  bulkEditRan: boolean;
}

const ONCE_A_TURN = JSON.stringify({
  error: 'only one bulk change a message; tell the seller what was prepared',
});

/**
 * The model loop of one seller message, outside any unit of work (phase 0 PR 2b): the model
 * answers or asks for the seller's READ tools, which the server runs with the seller's own
 * `CallContext` (ADR-0019 R3, R4); the results go back to the model as data. At most
 * `MAX_MODEL_ROUNDS` rounds of one turn id, `MAX_TOOL_CALLS_PER_ROUND` calls a round and
 * `TURN_BUDGET_MS` in all. A failed or slow provider ends the turn with the `unavailable` notice,
 * a refusal with `refused`.
 */
async function runSellerModel(
  deps: AssistantDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  history: readonly StoredMessage[],
  text: string,
  bulkEdit: { readonly offered: boolean; readonly conversationId: string },
): Promise<SellerTurn> {
  const turn: SellerTurn = {
    text: '',
    costMicroUsd: 0,
    notices: new Set(),
    changeSet: null,
    confirm: null,
    bulkEditRan: false,
  };
  const tools = sellerToolDeclarations(bulkEdit.offered);
  const messages: ModelMessage[] = [
    ...history.map((message): ModelMessage => ({
      role: message.role === 'buyer' ? 'user' : 'assistant',
      blocks: [{ type: 'text', text: message.text }],
    })),
    { role: 'user', blocks: [{ type: 'text', text }] },
  ];
  // A random id per seller message, made here: the gateway allows the capability's rounds per turn.
  const turnId = randomUUID();
  const started = deps.clock.now();
  for (let round = 0; round < MAX_MODEL_ROUNDS; round++) {
    const left = TURN_BUDGET_MS - started.until(deps.clock.now()).total({ unit: 'milliseconds' });
    if (left <= 0) {
      turn.text = '';
      turn.notices.add('unavailable');
      return turn;
    }
    const answer = await deps.sellerRuntime.complete(
      context,
      sellerId,
      {
        system: SELLER_INSTRUCTIONS,
        messages,
        tools,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
      },
      Math.min(MODEL_TIMEOUT_MS, left),
      turnId,
    );
    turn.costMicroUsd += answer.costMicroUsd;
    if (!answer.ok) {
      turn.text = '';
      turn.notices.add('unavailable');
      return turn;
    }
    if (answer.turn.stop === 'refusal') {
      turn.text = '';
      turn.notices.add('refused');
      return turn;
    }
    turn.text = answer.turn.blocks
      .flatMap((block) => (block.type === 'text' ? [block.text] : []))
      .join('\n');
    const calls = answer.turn.blocks.filter(
      (block): block is Extract<ModelBlock, { type: 'tool-call' }> => block.type === 'tool-call',
    );
    if (answer.turn.stop !== 'tool-use' || calls.length === 0) return turn;
    // The last round may not end on a tool call: its text, if any, is the answer.
    if (round === MAX_MODEL_ROUNDS - 1) return turn;
    const results: ModelBlock[] = [];
    for (const [index, call] of calls.entries()) {
      const parsed =
        index < MAX_TOOL_CALLS_PER_ROUND ? parseSellerToolCall(call.name, call.input) : null;
      // A tool the turn did not offer is refused like an unknown one.
      const request = parsed?.tool === 'propose_offer_changes' && !bulkEdit.offered ? null : parsed;
      let outcome: { forModel: string; isError: boolean };
      if (request === null) {
        outcome = { forModel: '{"error":"refused"}', isError: true };
      } else if (request.tool === 'propose_offer_changes') {
        if (turn.bulkEditRan) {
          outcome = { forModel: ONCE_A_TURN, isError: true };
        } else {
          turn.bulkEditRan = true;
          const ran = await proposeOfferChanges(deps, context, {
            conversationId: bulkEdit.conversationId,
            request,
          });
          turn.changeSet = ran.card;
          turn.confirm = ran.confirm;
          outcome = ran;
        }
      } else {
        outcome = await deps.sellerTools.run(context, request);
      }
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
 * One seller user's message to the seller assistant and its checked answer. In order:
 * 1. Input checks; the seller session (the use case's gate already checked the permission); no
 *    acting-as session.
 * 2. A read-only unit: the Market's switch and the conversation (owner: this user of this seller;
 *    anyone else, a teammate included, gets "not found"), its turns and history.
 * 3. The seller's plan, then the gateway's answer, then the user's 10-minute message rate.
 * 4. A unit that refuses at the seller's daily spend cap and counts the message against the team's
 *    month (one conditional statement; the month's cap is the plan's `messagesPerMonth`).
 * 5. The model, outside any unit, on the masked text; the reply guard drops any money, stock or
 *    certification claim and makes the rest inert.
 * 6. One unit: the conversation (created on its first message), the turn and the seller's spend;
 *    then the masked message and the reply, encrypted, when the Market keeps text.
 */
export async function sendSellerMessage(
  deps: AssistantDependencies,
  context: CallContext,
  input: SellerMessageInput,
): Promise<Result<SellerAssistantReply, SellerAssistantFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  const fields: FieldError[] = [];
  const id = parseConversationId(input?.conversationId);
  if (!id.ok) fields.push(id.error);
  const text = parseMessageText(input?.text);
  if (!text.ok) fields.push(text.error);
  if (!id.ok || !text.ok) return err({ code: 'validation.failed', fields });
  const conversationId = id.value;
  const owner: ConversationOwner = {
    kind: 'seller-user',
    accountId: caller.accountId,
    sellerId: caller.sellerId,
  };
  const { market } = context;

  type Loaded = {
    settings: SellerAssistantSettings;
    conversation: FoundConversation | null;
    history: readonly StoredMessage[];
  };
  const loaded = await deps.unitOfWork.run<Loaded, SellerAssistantFailure>(
    market,
    async () => {
      const { settings } = await currentSellerSettings(deps, market);
      if (!settings.enabled) return err({ code: 'assistant.off' });
      const conversation = await deps.conversations.find(market, conversationId);
      // A deleted or purged id is spent: refused before any model call.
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

  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return err({ code: 'assistant.not-in-plan' });
  const availability = await deps.sellerRuntime.availability(context, caller.sellerId);
  if (availability === 'over-budget') return err({ code: 'assistant.paused' });
  if (availability !== 'on') return err({ code: 'assistant.off' });
  const throttled = await checkRate(
    deps,
    `seller-user:${market.marketId}:${caller.accountId}`,
    settings.userMessagesPer10Minutes,
  );
  if (throttled !== null) return err(throttled);

  const today = deps.calendar.dayOf(market, deps.clock.now());
  const { start, next } = monthOf(today);
  const taken = await deps.unitOfWork.run<number, SellerAssistantFailure>(market, async () => {
    if (
      (await deps.sellerUsage.spendOn(market, caller.sellerId, today)) >=
      grant.dailySpendCapMicroUsd
    ) {
      return err({ code: 'assistant.paused' });
    }
    if (
      !(await deps.sellerUsage.takeMessage(market, caller.sellerId, start, grant.messagesPerMonth))
    ) {
      return err({ code: 'assistant.limit-reached' });
    }
    return ok(await deps.sellerUsage.messagesIn(market, caller.sellerId, start));
  });
  if (!taken.ok) return taken;
  const usage: SellerAssistantUsage = {
    messagesUsed: Math.min(taken.value, grant.messagesPerMonth),
    messagesPerMonth: grant.messagesPerMonth,
    resetsOn: next.toString(),
  };

  // A message with a word the Market blocks for the assistant never reaches the model: the fixed
  // notice, nothing stored and no spend. It has counted against the limits above.
  const blockedTerms = deps.blockedWords.termsFor(market);
  if (blockedTerms.length > 0 && holdsBlockedTerm(text.value, blockedTerms)) {
    return ok({
      conversationId,
      sentences: [],
      notices: ['blocked-word'],
      usage,
      changeSet: null,
      confirmBulkEdit: null,
    });
  }

  const masked = maskPersonalData(text.value);
  const turn = await runSellerModel(deps, context, caller.sellerId, history, masked, {
    offered: featuresOf(settings, grant).includes('bulk-edit'),
    conversationId,
  });
  const guarded = guardReply(turn.text, blockedTerms);
  for (const notice of guarded.notices) turn.notices.add(notice);
  const replyText = guarded.sentences.join(' ');

  const now = deps.clock.now();
  const retentionDays = conversation?.retentionDays ?? sellerRetentionDays(settings.retention);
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
      // A bulk edit of this turn may have made the (empty) conversation to hold its change set.
      if (!counted) {
        const held = await deps.conversations.find(market, conversationId);
        counted = held !== null && sameOwner(held.owner, owner) && held.turns === 0;
      }
    }
    counted =
      counted &&
      (await deps.conversations.countTurn(market, conversationId, conversation?.turns ?? 0, now));
    // What the gateway settled for this turn, against the seller's daily cap.
    await deps.sellerUsage.addSpend(market, caller.sellerId, today, turn.costMicroUsd);
    return ok({ counted });
  });
  if (written.ok && written.value.counted && retentionDays > 0) {
    await deps.unitOfWork.run<null, never>(market, async () => {
      await deps.conversations.append(market, conversationId, {
        role: 'seller',
        text: masked,
        cards: [],
        at: now,
      });
      await deps.conversations.append(market, conversationId, {
        role: 'seller-assistant',
        text: replyText,
        cards: [],
        at: now,
        notices: [...turn.notices],
      });
      return ok(null);
    });
  }
  return ok({
    conversationId,
    sentences: guarded.sentences,
    notices: [...turn.notices],
    usage,
    changeSet: turn.changeSet,
    confirmBulkEdit: turn.confirm,
  });
}

// ---------------------------------------------------------------------------------------------
// The Market's seller assistant settings (the "Seller assistant" card under Settings › AI).

export type SellerSettingsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly SellerFieldError[] }
  /** Another admin saved first; the screen reloads. `lastChanged` is the winning save. */
  | { readonly code: 'assistant.conflict'; readonly lastChanged?: LastChanged | null }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };

export interface SellerSettingsView {
  /** 0 while the built-in defaults are in force (assistant off). */
  readonly version: number;
  readonly settings: SellerAssistantSettings;
}

export interface SellerSettingsPage extends SellerSettingsView {
  readonly lastChanged: LastChanged | null;
}

/** The audit rows of the card's history. */
export const SELLER_SETTINGS_CHANGES: ChangeScope = {
  actions: [AssistantSellerSettingsChanged.action],
  targetId: 'seller-assistant-settings',
  // The sides are `sellerSnapshot`: a switch and counts, all on the card.
  values: {
    sides: [
      'enabled',
      'userMessagesPer10Minutes',
      'sellerFilesPerHour',
      'liveChangeSetsPerSeller',
      'maxRowsPerFile',
      'features',
      'retentionDays',
    ],
  },
};

function sellerSnapshot(version: number, settings: SellerAssistantSettings) {
  return {
    version,
    enabled: settings.enabled,
    userMessagesPer10Minutes: settings.userMessagesPer10Minutes,
    sellerFilesPerHour: settings.sellerFilesPerHour,
    liveChangeSetsPerSeller: settings.liveChangeSetsPerSeller,
    maxRowsPerFile: settings.maxRowsPerFile,
    features: settings.features.length,
    retentionDays: sellerRetentionDays(settings.retention),
  };
}

export async function viewSellerAssistantSettings(
  deps: AssistantDependencies,
  context: CallContext,
): Promise<Result<SellerSettingsView, SellerSettingsFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<SellerSettingsView, SellerSettingsFailure>(
    context.market,
    async () => ok(await currentSellerSettings(deps, context.market)),
    { readOnly: true },
  );
}

function stepUpFailure(refusal: StepUpRefusal): SellerSettingsFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/**
 * A senior admin replaces the Market's seller assistant settings from the version they saw (design
 * section 13): every change is a new insert-only version and an audit row. Switching the assistant
 * off needs a reason (design section 12), stored on the row; that change alone needs no two-step
 * code, so it can be done at once in an incident. Every other change spends the admin's fresh
 * two-step code in the change's unit.
 */
export async function setSellerAssistantSettings(
  deps: AssistantDependencies,
  context: CallContext,
  input: {
    readonly settings: unknown;
    readonly expectedVersion: unknown;
    readonly reason?: unknown;
  },
): Promise<Result<SellerSettingsView, SellerSettingsFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const fields: SellerFieldError[] = [];
  const expected = input?.expectedVersion;
  if (typeof expected !== 'number' || !Number.isSafeInteger(expected) || expected < 0) {
    fields.push({ path: 'expectedVersion', code: 'range' });
  }
  const parsed = parseSellerAssistantSettings(input?.settings);
  if (!parsed.ok) fields.push(...parsed.error);
  if (fields.length > 0 || !parsed.ok) return err({ code: 'validation.failed', fields });
  const next = parsed.value;
  const now = deps.clock.now();

  return deps.unitOfWork.run<SellerSettingsView, SellerSettingsFailure>(
    context.market,
    async () => {
      const { version: currentVersion, settings: before } = await currentSellerSettings(
        deps,
        context.market,
      );
      if (expected !== currentVersion) return err({ code: 'assistant.conflict' } as const);
      if (sameSellerSettings(before, next))
        return ok({ version: currentVersion, settings: before });

      const switchingOff = before.enabled && !next.enabled;
      let offReason: string | null = null;
      if (switchingOff) {
        const reason = parseOffReason(input?.reason);
        if (!reason.ok) return err({ code: 'validation.failed', fields: [reason.error] });
        offReason = reason.value;
      }
      // Only switching off, nothing else: no two-step code. Anything else spends one.
      const onlyOff = switchingOff && sameSellerSettings({ ...before, enabled: false }, next);
      if (!onlyOff) {
        const spent = await deps.stepUp.consume(context, ASSISTANT_SELLER_SETTINGS_STEP_UP);
        if (!spent.ok) return err(stepUpFailure(spent.error));
      }

      const version = currentVersion + 1;
      const written = await deps.sellerSettings.append(context.market, {
        version,
        settings: next,
        changedAt: now,
        changedBy: actor.accountId,
        offReason,
      });
      if (!written) return err({ code: 'assistant.conflict' } as const);
      await deps.audit.record(
        context,
        AssistantSellerSettingsChanged.entry('seller-assistant-settings', {
          before: sellerSnapshot(currentVersion, before),
          after: sellerSnapshot(version, next),
        }),
      );
      return ok({ version, settings: next });
    },
  );
}
