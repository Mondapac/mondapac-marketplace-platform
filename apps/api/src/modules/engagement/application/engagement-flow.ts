import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  readBehaviour,
  RECENT_VIEWS_LIMIT,
  retentionEdges,
  type BehaviourFacts,
  type FieldProblem,
} from '../domain/behaviour-event';
import type { EngagementDependencies } from './engagement-dependencies';
import type { BehaviourSubject, RecentViews } from './ports/behaviour-event.repository';
import type { PersonalizationSettingRecord } from './ports/personalization-setting.repository';

// Behaviour capture (personalization package 1a). The storefront reports what a shopper viewed,
// searched for or added to the cart; a signed-in customer's event is kept under the account, a
// guest's under the hash of the engagement guest cookie, only after the guest accepted it in the
// storefront's cookie bar. Nothing is recorded when the browser sends Global Privacy Control or the customer switched personalization off; switching it off
// deletes what was recorded. Ids only: no event, log or error carries the search text, the guest
// token or an account id.

export type RecordFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] };

/** What the guest cookie must do after a guest event: set a new token, clear it, or nothing. */
export type GuestCookie =
  { readonly action: 'set'; readonly token: string } | { readonly action: 'clear' } | null;

/** The body of an event (see `readBehaviour`), and whether the browser sent `Sec-GPC: 1`. */
export interface RecordInput {
  readonly event: Readonly<Record<string, unknown>>;
  readonly globalPrivacyControl: boolean;
}

export interface RecordGuestInput extends RecordInput {
  /** The raw token of the engagement guest cookie; null when there is none. */
  readonly token: string | null;
  /** Whether the buyer accepted the behaviour cookie in the storefront's cookie bar. */
  readonly consent: boolean;
}

export interface Recorded {
  readonly recorded: boolean;
}

export interface PersonalizationView {
  /** Whether behaviour is recorded and used for this customer. */
  readonly enabled: boolean;
  /** When the customer last changed it; null when they never did. */
  readonly changedAt: Temporal.Instant | null;
}

export type PersonalizationFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

/**
 * What a recent-views read is asked for besides the caller: the browser's privacy signals and,
 * for a guest, the raw token of the engagement guest cookie. A signed-in customer's token (and
 * consent header) are ignored: the account and its switch decide.
 */
export interface RecentViewsInput {
  readonly globalPrivacyControl: boolean;
  /** Whether the storefront says the guest accepted the behaviour cookie. */
  readonly consent: boolean;
  /** The raw token of the engagement guest cookie; null when there is none. */
  readonly guestToken: string | null;
}

export type RecentViewsFailure = { readonly code: 'access.denied' };

const NO_VIEWS: RecentViews = { productIds: [], categoryIds: [] };

/** The signed-in customer's account; null for any other actor (fail closed). */
function customerOf(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'customer' ? actor.accountId : null;
}

const viewOf = (record: PersonalizationSettingRecord | null): PersonalizationView => ({
  enabled: record?.enabled ?? true,
  changedAt: record?.changedAt ?? null,
});

async function append(
  deps: EngagementDependencies,
  context: CallContext,
  subject: BehaviourSubject,
  facts: BehaviourFacts,
): Promise<void> {
  await deps.events.append(context.market, {
    id: deps.ids.next<'BehaviourEvent'>(),
    subject,
    facts,
    occurredAt: deps.clock.now(),
  });
}

/**
 * A signed-in customer's event. Recorded unless the browser sent Global Privacy Control or the
 * customer switched personalization off; `recorded` says which.
 */
export async function recordCustomerEvent(
  deps: EngagementDependencies,
  context: CallContext,
  input: RecordInput,
): Promise<Result<Recorded, RecordFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const read = readBehaviour(input.event);
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl) return ok({ recorded: false });

  // The account's lock, shared, before the setting is read: an event read as "on" cannot commit
  // after the switch-off deleted the account's events (Hassan M1, PR #411). The switch takes it
  // exclusive, so it waits for the records in flight and the records after it read the new
  // setting (READ COMMITTED reads a fresh snapshot per statement). No SERIALIZABLE, so no 40001
  // when several events of one customer arrive at once.
  return deps.unitOfWork.run<Recorded, RecordFailure>(context.market, async () => {
    await deps.settings.lockAccount(context.market, accountId, 'shared');
    const setting = await deps.settings.find(context.market, accountId);
    if (!viewOf(setting).enabled) return ok({ recorded: false });
    await append(deps, context, { kind: 'account', accountId }, read.facts);
    return ok({ recorded: true });
  });
}

/**
 * A guest's event, under the hash of the engagement guest cookie. A guest without a well-formed
 * cookie gets a new token (set only on a success). Global Privacy Control records nothing, sets
 * no cookie and expires one sent.
 */
export async function recordGuestEvent(
  deps: EngagementDependencies,
  context: CallContext,
  input: RecordGuestInput,
): Promise<Result<Recorded & { readonly cookie: GuestCookie }, RecordFailure>> {
  const read = readBehaviour(input.event);
  if (!read.ok) return err({ code: 'validation.failed', fields: read.fields });
  if (input.globalPrivacyControl || !input.consent) {
    // Nothing is recorded, and a guest cookie set before is expired, so no hash stays linkable.
    return ok({ recorded: false, cookie: input.token === null ? null : { action: 'clear' } });
  }

  const known = input.token === null ? null : deps.guestTokens.hashOf(input.token);
  const issued = known === null ? deps.guestTokens.issue() : null;
  const guestHash = known ?? issued!.hash;
  return deps.unitOfWork.run<Recorded & { readonly cookie: GuestCookie }, RecordFailure>(
    context.market,
    async () => {
      await append(deps, context, { kind: 'guest', guestHash }, read.facts);
      return ok({
        recorded: true,
        cookie: issued === null ? null : { action: 'set', token: issued.token },
      });
    },
  );
}

/**
 * A signed-in customer's recent views: distinct product and category ids, newest first, at most
 * 50 of each. Empty with Global Privacy Control or when the customer switched personalization
 * off (nothing is read then). Reads only; never records, never touches a cookie.
 */
export async function recentViewsOfCustomer(
  deps: EngagementDependencies,
  context: CallContext,
  input: RecentViewsInput,
): Promise<Result<RecentViews, RecentViewsFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  if (input.globalPrivacyControl) return ok(NO_VIEWS);
  return deps.unitOfWork.run<RecentViews, RecentViewsFailure>(
    context.market,
    async () => {
      const setting = await deps.settings.find(context.market, accountId);
      if (!viewOf(setting).enabled) return ok(NO_VIEWS);
      return ok(
        await deps.events.recentViews(
          context.market,
          { kind: 'account', accountId },
          RECENT_VIEWS_LIMIT,
        ),
      );
    },
    { readOnly: true },
  );
}

/**
 * A guest's recent views, under the hash of the engagement guest cookie. Empty without
 * `Engagement-Consent: granted`, with Global Privacy Control, or without a well-formed cookie
 * (nothing is read then). Reads only: no token is issued and no cookie is set, extended or
 * cleared.
 */
export async function recentViewsOfGuest(
  deps: EngagementDependencies,
  context: CallContext,
  input: RecentViewsInput,
): Promise<Result<RecentViews, RecentViewsFailure>> {
  if (input.globalPrivacyControl || !input.consent || input.guestToken === null) {
    return ok(NO_VIEWS);
  }
  const guestHash = deps.guestTokens.hashOf(input.guestToken);
  if (guestHash === null) return ok(NO_VIEWS);
  return deps.unitOfWork.run<RecentViews, RecentViewsFailure>(
    context.market,
    async () =>
      ok(
        await deps.events.recentViews(
          context.market,
          { kind: 'guest', guestHash },
          RECENT_VIEWS_LIMIT,
        ),
      ),
    { readOnly: true },
  );
}

/** The customer reads their personalization switch (on unless they switched it off). */
export async function viewPersonalization(
  deps: EngagementDependencies,
  context: CallContext,
): Promise<Result<PersonalizationView, PersonalizationFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<PersonalizationView, PersonalizationFailure>(
    context.market,
    async () => ok(viewOf(await deps.settings.find(context.market, accountId))),
    { readOnly: true },
  );
}

/**
 * The customer switches personalization on or off (`enabled`, required). Switching it off also
 * deletes every event recorded for the account, in the same unit. Nothing changes when the value
 * is the one it already has.
 */
export async function setPersonalization(
  deps: EngagementDependencies,
  context: CallContext,
  input: Readonly<Record<string, unknown>>,
): Promise<Result<PersonalizationView, PersonalizationFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const enabled = input?.enabled;
  if (enabled === undefined) {
    return err({ code: 'validation.failed', fields: [{ path: 'enabled', code: 'required' }] });
  }
  if (typeof enabled !== 'boolean') {
    return err({ code: 'validation.failed', fields: [{ path: 'enabled', code: 'type' }] });
  }

  // The account's lock, exclusive, first: one switch at a time per account (so a first write and
  // a concurrent one cannot both insert the row), and no record of the account in between.
  return deps.unitOfWork.run<PersonalizationView, PersonalizationFailure>(
    context.market,
    async () => {
      await deps.settings.lockAccount(context.market, accountId, 'exclusive');
      const before = await deps.settings.find(context.market, accountId);
      if (viewOf(before).enabled === enabled) return ok(viewOf(before));
      const now = deps.clock.now();
      const record: PersonalizationSettingRecord = {
        id: before?.id ?? deps.ids.next<'PersonalizationSetting'>(),
        accountId,
        enabled,
        changedAt: now,
        createdAt: before?.createdAt ?? now,
      };
      await deps.settings.save(context.market, record);
      if (!enabled) await deps.events.deleteForAccount(context.market, accountId);
      return ok(viewOf(record));
    },
  );
}

/**
 * Deletes, for one Market, the events past their retention, an account's and a guest's each by its own
 * period (the law rule `behaviour`, ADR-0076); nothing without one or while it is on hold. One unit deletes
 * one day of them, the oldest first, and the period is asked again before each: a shorter period or the
 * end of a hold can leave months to delete, and a new hold stops the next day. Safe to run twice and
 * concurrently.
 */
export async function purgeExpiredEvents(
  deps: EngagementDependencies,
  context: CallContext,
): Promise<Result<{ readonly accountEvents: number; readonly guestEvents: number }, never>> {
  const accountEvents = await purgeExpiredOf(deps, context, 'account');
  if (!accountEvents.ok) return accountEvents;
  const guestEvents = await purgeExpiredOf(deps, context, 'guest');
  if (!guestEvents.ok) return guestEvents;
  return ok({ accountEvents: accountEvents.value, guestEvents: guestEvents.value });
}

async function purgeExpiredOf(
  deps: EngagementDependencies,
  context: CallContext,
  of: 'account' | 'guest',
): Promise<Result<number, never>> {
  const { market } = context;
  const now = deps.clock.now();
  let deleted = 0;
  let from: Temporal.Instant | null = null;
  for (;;) {
    const kept = await deps.retention.toDeleteBy(context, 'behaviour');
    if (kept === null) return ok(deleted);
    const edge = retentionEdges(kept, now)[of];
    if (from === null) {
      const oldest = await deps.unitOfWork.run<Temporal.Instant | null, never>(
        market,
        async () => ok(await deps.events.oldestBefore(market, of, edge)),
        { readOnly: true },
      );
      if (!oldest.ok) return oldest;
      if (oldest.value === null) return ok(deleted);
      from = oldest.value;
    }
    const start: Temporal.Instant = from;
    if (Temporal.Instant.compare(start, edge) >= 0) return ok(deleted);
    const nextDay: Temporal.Instant = start.add({ hours: 24 });
    const end = Temporal.Instant.compare(nextDay, edge) < 0 ? nextDay : edge;
    const gone = await deps.unitOfWork.run<number, never>(market, async () =>
      ok(await deps.events.purgeBetween(market, of, start, end)),
    );
    if (!gone.ok) return gone;
    deleted += gone.value;
    from = end;
  }
}

/**
 * Deletes everything engagement holds about one account in the Market: its events and its
 * switch. For account deletion (customers package 5); safe to run twice.
 */
export async function forgetAccount(
  deps: EngagementDependencies,
  context: CallContext,
  input: { readonly accountId: Id<'Account'> },
): Promise<Result<{ readonly events: number }, never>> {
  return deps.unitOfWork.run(context.market, async () => {
    // Exclusive, like the switch: a record in flight commits first and is deleted here.
    await deps.settings.lockAccount(context.market, input.accountId, 'exclusive');
    const events = await deps.events.deleteForAccount(context.market, input.accountId);
    await deps.settings.delete(context.market, input.accountId);
    // The store follows go too (phase 3). No unfollow event: `customers` removes the account's
    // per-seller rows in its own erasure unit.
    await deps.follows.deleteForAccount(context.market, input.accountId);
    return ok({ events });
  });
}
