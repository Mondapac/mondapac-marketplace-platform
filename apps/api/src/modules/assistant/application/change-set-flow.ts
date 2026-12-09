import { randomBytes } from 'node:crypto';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { AssistantChangeSetCreated } from '../domain/audit';
import {
  buildChangeSet,
  changeSetIdOf,
  changeSetState,
  FEATURE_OF_KIND,
  isPriceTarget,
  MAX_CHANGE_SET_ROWS,
  parseChangeSetId,
  RIGHT_OF_TARGET,
  sourceOfSaved,
  targetKey,
  type BuildFailure,
  type ChangeInstruction,
  type ChangeSetKind,
  type ChangeSetRight,
  type ChangeSetRow,
  type ChangeSetState,
  type ChangeSetTarget,
  type ChangeSource,
  type ProposedRow,
} from '../domain/change-set';
import { sellerRetentionDays } from '../domain/seller-assistant-settings';
import type { AssistantDependencies } from './assistant-dependencies';
import { sameOwner } from './conversation-flow';
import type { ConversationOwner } from './ports/conversation.repository';
import {
  currentSellerSettings,
  featuresOf,
  isActingAs,
  sellerCallerOf,
  type SellerCaller,
} from './seller-caller';
import type { SellerAssistantGrant } from './ports/seller-assistant';

// The ChangeSet engine's use (seller assistant design sections 3, 10 and 12; build phase 1, PR 4):
// a tool of the seller's own turn makes a change set from rows it selected; the seller panel reads
// it (to show the rows as unsaved suggestions) or discards it; a save asks where a saved value came
// from, which uses that row once. Checked on every step, on the server: a seller user's session, no
// Login-as-Seller (R3), the Market's switch, the seller's plan and the kind's feature, and the
// user's rights now (price, stock, draft), so a removed member or a changed role loses the rows at
// once. Another user's set, a teammate's too, is "not found".

export type ChangeSetFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.acting-as-refused' }
  | { readonly code: 'assistant.off' }
  | { readonly code: 'assistant.not-in-plan' }
  /** The Market or the plan does not offer this kind (price-list, bulk-edit). */
  | { readonly code: 'assistant.feature-off' }
  | { readonly code: 'assistant.conversation-not-found' }
  /** The seller already has the Market's number of open change sets. */
  | { readonly code: 'assistant.change-set-limit'; readonly limit: number }
  | { readonly code: 'assistant.change-set-not-found' }
  | BuildFailure;

export interface CreateChangeSetInput {
  readonly conversationId: string;
  readonly kind: ChangeSetKind;
  /** The seller prompt version of the turn that made it. */
  readonly promptVersion: string;
  readonly currency: string;
  /** A bulk edit's transform (phase 2); null for a price list, whose rows carry their values. */
  readonly instruction: ChangeInstruction | null;
  readonly rows: readonly ProposedRow[];
}

/** What the tool tells the model and the panel's summary card: counts, never values. */
export interface ChangeSetSummary {
  readonly id: string;
  readonly kind: ChangeSetKind;
  readonly expiresAt: string;
  readonly rows: number;
  readonly unchanged: number;
  readonly withheld: number;
  readonly outOfRange: number;
}

/** One row as the seller panel shows it: the target, the value now, the suggestion. */
export interface ChangeSetRowView {
  readonly rowNo: number;
  readonly target: ChangeSetTarget;
  /** Prices: minor units as a string with the currency; stock: a count. Null for none yet. */
  readonly before: ChangeSetValue | null;
  readonly after: ChangeSetValue;
  readonly baseVersion: number | null;
  readonly sourceLine: number | null;
  readonly used: boolean;
}

export type ChangeSetValue =
  { readonly amount: string; readonly currency: string } | { readonly count: number };

export interface ChangeSetView {
  readonly id: string;
  readonly kind: ChangeSetKind;
  readonly state: ChangeSetState;
  readonly createdAt: string;
  readonly expiresAt: string;
  /** The rows the user may change now; rows of a right they lost are left out. */
  readonly rows: readonly ChangeSetRowView[];
}

/**
 * Makes the empty conversation that holds a change set (it is deleted with it), when the seller's
 * conversation does not exist yet; true when it exists now. No message is written.
 */
export async function holdConversation(
  deps: AssistantDependencies,
  context: CallContext,
  conversationId: string,
): Promise<boolean> {
  const caller = sellerCallerOf(context);
  if (caller === null) return false;
  const { market } = context;
  const held = await deps.unitOfWork.run<boolean, never>(market, async () => {
    const existing = await deps.conversations.find(market, conversationId);
    if (existing !== null) return ok(true);
    const { settings } = await currentSellerSettings(deps, market);
    return ok(
      await deps.conversations.create(market, {
        id: conversationId,
        owner: { kind: 'seller-user', accountId: caller.accountId, sellerId: caller.sellerId },
        turns: 0,
        retentionDays: sellerRetentionDays(settings.retention),
        startedAt: deps.clock.now(),
      }),
    );
  });
  return held.ok && held.value;
}

/** The plan's grant and the Market's settings for one call, or the refusal. */
async function openFor(
  deps: AssistantDependencies,
  context: CallContext,
  caller: SellerCaller | null,
): Promise<
  Result<
    {
      readonly caller: SellerCaller;
      readonly grant: SellerAssistantGrant;
      readonly rights: ReadonlySet<ChangeSetRight>;
    },
    ChangeSetFailure
  >
> {
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  // Outside any unit: the entitlement is another module's facade, the rights the use-case gate.
  const grant = await deps.sellerEntitlements.own(context);
  if (grant === null) return err({ code: 'assistant.not-in-plan' });
  const rights = await deps.changeSetAccess.rights(context);
  return ok({ caller, grant, rights });
}

const holderOf = (caller: SellerCaller) => ({
  sellerId: caller.sellerId,
  accountId: caller.accountId,
});

const mayChange = (rights: ReadonlySet<ChangeSetRight>, row: { target: ChangeSetTarget }) =>
  RIGHT_OF_TARGET[row.target.kind].every((right) => rights.has(right));

/**
 * Makes a change set from rows a tool of the seller's own turn selected (never from a file's or a
 * pasted text's own words: the tools that call this run only on a turn the seller typed). The
 * engine checks and transforms the rows; nothing is saved to an Offer. Called outside a unit.
 */
export async function createChangeSet(
  deps: AssistantDependencies,
  context: CallContext,
  input: CreateChangeSetInput,
): Promise<Result<ChangeSetSummary, ChangeSetFailure>> {
  const opened = await openFor(deps, context, sellerCallerOf(context));
  if (!opened.ok) return opened;
  const { caller, grant, rights } = opened.value;
  const conversationId = parseId(input.conversationId);
  if (!conversationId.ok) return err({ code: 'assistant.conversation-not-found' });
  const { market } = context;
  const id = changeSetIdOf(randomBytes(16));
  const now = deps.clock.now();
  const owner: ConversationOwner = {
    kind: 'seller-user',
    accountId: caller.accountId,
    sellerId: caller.sellerId,
  };

  return deps.unitOfWork.run<ChangeSetSummary, ChangeSetFailure>(market, async () => {
    const { settings } = await currentSellerSettings(deps, market);
    if (!settings.enabled) return err({ code: 'assistant.off' });
    if (!featuresOf(settings, grant).includes(FEATURE_OF_KIND[input.kind])) {
      return err({ code: 'assistant.feature-off' });
    }
    const conversation = await deps.conversations.find(market, input.conversationId);
    if (conversation === null || !sameOwner(conversation.owner, owner)) {
      return err({ code: 'assistant.conversation-not-found' });
    }
    const live = await deps.changeSets.liveCount(market, caller.sellerId, now);
    if (live >= settings.liveChangeSetsPerSeller) {
      return err({ code: 'assistant.change-set-limit', limit: settings.liveChangeSetsPerSeller });
    }
    const built = buildChangeSet({
      id,
      owner: { ...holderOf(caller), conversationId: input.conversationId },
      kind: input.kind,
      now,
      promptVersion: input.promptVersion,
      currency: input.currency,
      maxRows: Math.min(settings.maxRowsPerFile, grant.rowsPerFile, MAX_CHANGE_SET_ROWS),
      instruction: input.instruction,
      rows: input.rows,
      rights,
    });
    if (!built.ok) return built;
    const { changeSet, unchanged, withheld, outOfRange } = built.value;
    await deps.changeSets.insert(market, changeSet);
    const count = (test: (row: ChangeSetRow) => boolean) => changeSet.rows.filter(test).length;
    await deps.audit.record(
      context,
      AssistantChangeSetCreated.entry(conversationId.value, {
        after: {
          kind: changeSet.kind,
          rows: changeSet.rows.length,
          priceRows: count((row) => isPriceTarget(row.target.kind)),
          stockRows: count((row) => !isPriceTarget(row.target.kind)),
          draftRows: count((row) => row.target.kind.startsWith('draft-')),
          withheld,
          expiresAt: changeSet.expiresAt,
        },
      }),
    );
    return ok({
      id,
      kind: changeSet.kind,
      expiresAt: changeSet.expiresAt.toString(),
      rows: changeSet.rows.length,
      unchanged,
      withheld,
      outOfRange,
    });
  });
}

function valueOf(row: ChangeSetRow, value: bigint): ChangeSetValue {
  return row.currency === null
    ? { count: Number(value) }
    : { amount: value.toString(), currency: row.currency };
}

/** The holder's change set for the seller panel, with the rows the user may change now. */
export async function viewChangeSet(
  deps: AssistantDependencies,
  context: CallContext,
  rawId: unknown,
): Promise<Result<ChangeSetView, ChangeSetFailure>> {
  const opened = await openFor(deps, context, sellerCallerOf(context));
  if (!opened.ok) return opened;
  const { caller, rights } = opened.value;
  const id = parseChangeSetId(rawId);
  if (id === null) return err({ code: 'assistant.change-set-not-found' });
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<ChangeSetView, ChangeSetFailure>(
    market,
    async () => {
      const { settings } = await currentSellerSettings(deps, market);
      if (!settings.enabled) return err({ code: 'assistant.off' });
      const found = await deps.changeSets.find(market, holderOf(caller), id);
      if (found === null) return err({ code: 'assistant.change-set-not-found' });
      const used = new Set(found.usedRows);
      return ok({
        id: found.id,
        kind: found.kind,
        state: changeSetState(found, now),
        createdAt: found.createdAt.toString(),
        expiresAt: found.expiresAt.toString(),
        rows: found.rows
          .filter((row) => mayChange(rights, row))
          .map((row) => ({
            rowNo: row.rowNo,
            target: row.target,
            before: row.before === null ? null : valueOf(row, row.before),
            after: valueOf(row, row.after),
            baseVersion: row.baseVersion,
            sourceLine: row.sourceLine,
            used: used.has(row.rowNo),
          })),
      });
    },
    { readOnly: true },
  );
}

/** The seller discards the holder's open change set ("Discard" on the save bar). */
export async function discardChangeSet(
  deps: AssistantDependencies,
  context: CallContext,
  rawId: unknown,
): Promise<Result<{ readonly discarded: true }, ChangeSetFailure>> {
  const caller = sellerCallerOf(context);
  if (caller === null) return err({ code: 'access.denied' });
  if (isActingAs(context)) return err({ code: 'access.acting-as-refused' });
  const id = parseChangeSetId(rawId);
  if (id === null) return err({ code: 'assistant.change-set-not-found' });
  const now = deps.clock.now();
  return deps.unitOfWork.run(context.market, async () =>
    (await deps.changeSets.discard(context.market, holderOf(caller), id, now))
      ? ok({ discarded: true as const })
      : err({ code: 'assistant.change-set-not-found' as const }),
  );
}

/**
 * Where a value the seller just saved came from (design section 10): the save sends the change
 * set id it was staged from as an unverified tag (`X-Change-Set-Id`); this checks it. A row of the
 * caller's own open set with that target is used once: `assistant` when saved as suggested,
 * `assistant-edited` when the seller changed it. Anything else, including any failure, is
 * `manual`. Called after the save's own unit committed, never inside one.
 */
export async function changeSourceOf(
  deps: AssistantDependencies,
  context: CallContext,
  input: {
    readonly changeSetId: unknown;
    readonly target: ChangeSetTarget;
    readonly saved: bigint;
  },
): Promise<ChangeSource> {
  const caller = sellerCallerOf(context);
  if (caller === null || isActingAs(context)) return 'manual';
  const id = parseChangeSetId(input.changeSetId);
  if (id === null) return 'manual';
  try {
    const rights = await deps.changeSetAccess.rights(context);
    if (!mayChange(rights, input)) return 'manual';
    const now = deps.clock.now();
    const used = await deps.unitOfWork.run<ChangeSetRow | null, never>(context.market, async () =>
      ok(
        await deps.changeSets.useRow(
          context.market,
          holderOf(caller),
          id,
          targetKey(input.target),
          now,
        ),
      ),
    );
    return used.ok ? sourceOfSaved(used.value, input.saved) : 'manual';
  } catch {
    return 'manual';
  }
}

/** The hourly purge: expired sets an hour past their expiry, in batches (rows cascade). */
export const CHANGE_SET_PURGE_GRACE_MINUTES = 60;
export const CHANGE_SET_PURGE_BATCH = 500;
export const MAX_CHANGE_SET_PURGE_BATCHES = 20;

export async function purgeChangeSets(
  deps: AssistantDependencies,
  context: CallContext,
): Promise<Result<{ readonly purged: number }, never>> {
  const before = deps.clock.now().subtract({ minutes: CHANGE_SET_PURGE_GRACE_MINUTES });
  let purged = 0;
  for (let batches = 1; ; batches += 1) {
    const batch = await deps.unitOfWork.run<number, never>(context.market, async () =>
      ok(await deps.changeSets.purgeExpired(context.market, before, CHANGE_SET_PURGE_BATCH)),
    );
    if (!batch.ok) return batch;
    purged += batch.value;
    // The rest waits for the next run.
    if (batch.value < CHANGE_SET_PURGE_BATCH || batches >= MAX_CHANGE_SET_PURGE_BATCHES) {
      return ok({ purged });
    }
  }
}
