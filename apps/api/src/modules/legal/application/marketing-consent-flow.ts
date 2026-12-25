import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { MarketingConsentChanged } from '../domain/events';
import {
  EMAIL_KINDS,
  isCustomerConsentSource,
  isEmailKind,
  KIND_WORDINGS,
  kindsOf,
  PUSH_CHOICE,
  SINGLE_CHOICE,
  type ConsentSource,
  type ConsentWording,
  type EmailKind,
  type MarketingChannel,
} from '../domain/marketing-consent';
import type { LegalDependencies } from './legal-dependencies';
import type { MarketingConsentRecord } from './ports/marketing-consent.repository';

// Marketing email consent (personalization package 1b, customers package 4). Express opt-in: no
// record means no consent. A signed-in customer reads and changes their own consent; the
// one-click unsubscribe link (notifications) withdraws it; a marketing send asks whether it is
// granted for its kind (marketing plan PR 5.1). The consent row holds the kinds: `granted` is true
// while at least one is agreed to, and the unsubscribe link takes all of them away. Only a real change is recorded, and every change is appended to the history with its
// source and time, and announced as `legal.marketing-consent-changed.v1` (the account and the
// channel; customers copies it onto the customer's timeline). No email address, and no consent
// value or source, reaches a log or an event.

export type EmailPreferencesFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface EmailPreferencesView {
  /** Whether the customer agreed to receive marketing email. */
  readonly marketing: boolean;
  /** The choice per kind; null while the Market offers one choice for all. */
  readonly kinds: Readonly<Record<EmailKind, boolean>> | null;
  /** When it last changed; null when the customer never chose. */
  readonly changedAt: Temporal.Instant | null;
}

/**
 * The body of a change. One choice for all: `marketing` and `source` (`sign-up` or `account`). Or
 * a choice per kind, while the Market offers it: `kinds` (only the kinds that change) and `wording`.
 */
export type EmailPreferencesInput = Readonly<Record<string, unknown>>;

/** What a customer says about notifications on their devices. */
export type PushConsentInput =
  { readonly granted: true; readonly wording: unknown } | { readonly granted: false };

const EMAIL: MarketingChannel = 'email';
const PUSH: MarketingChannel = 'push';

/** One row per account and channel: a first write and a concurrent one must not both insert. */
const SERIAL = { isolation: 'serializable' } as const;

/** The signed-in customer's account; null for any other actor (fail closed). */
function customerOf(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'customer' ? actor.accountId : null;
}

/** A consent as it should stand: the kinds, and the words when the customer agreed to any. */
interface Choice {
  readonly kinds: readonly EmailKind[];
  readonly wording: ConsentWording;
}

const viewOf = (
  deps: LegalDependencies,
  context: CallContext,
  record: MarketingConsentRecord | null,
): EmailPreferencesView => {
  const held = kindsOf(record);
  return {
    marketing: record?.granted === true,
    kinds: deps.policy.emailKindsEnabled(context.market)
      ? (Object.fromEntries(EMAIL_KINDS.map((kind) => [kind, held.includes(kind)])) as Record<
          EmailKind,
          boolean
        >)
      : null,
    changedAt: record?.changedAt ?? null,
  };
};

const sameKinds = (a: readonly EmailKind[], b: readonly EmailKind[]): boolean =>
  a.length === b.length && a.every((kind) => b.includes(kind));

/**
 * Sets the consent to what `choose` makes of the kinds held now, appends the change and writes its
 * event, unless nothing changes. Runs inside the caller's unit of work (so the event is written
 * with the change, or neither is). Answers the record as it now stands.
 */
async function change(
  deps: LegalDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  channel: MarketingChannel,
  source: ConsentSource,
  choose: (held: readonly EmailKind[]) => Choice | null,
): Promise<{ readonly record: MarketingConsentRecord | null; readonly changed: boolean }> {
  const before = await deps.consents.find(context.market, accountId, channel);
  const held = kindsOf(before);
  const choice = choose(held);
  const granted = choice !== null && choice.kinds.length > 0;
  if ((before?.granted ?? false) === granted && sameKinds(held, choice?.kinds ?? [])) {
    return { record: before, changed: false };
  }
  const now = deps.clock.now();
  const agreed = granted
    ? { kinds: choice.kinds, wording: choice.wording }
    : { kinds: null, wording: null };
  const record: MarketingConsentRecord = {
    id: before?.id ?? deps.ids.next<'MarketingConsent'>(),
    accountId,
    channel,
    granted,
    source,
    ...agreed,
    changedAt: now,
    createdAt: before?.createdAt ?? now,
  };
  const changeId = deps.ids.next<'MarketingConsentChange'>();
  await deps.consents.record(context.market, record, {
    id: changeId,
    accountId,
    channel,
    granted,
    source,
    ...agreed,
    occurredAt: now,
  });
  // The account and the channel only: the value, the kinds and the source stay in legal's history.
  await deps.outbox.append(context, [
    MarketingConsentChanged.record({
      aggregateId: changeId,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { accountId, channel },
    }),
  ]);
  return { record, changed: true };
}

const isMap = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type Fields = { path: string; code: string }[];

/** The change a body asks for, or the fields it gets wrong. */
function parseChange(
  input: EmailPreferencesInput,
  kindsEnabled: boolean,
): {
  readonly fields: Fields;
  readonly source: 'sign-up' | 'account';
  readonly choose: (held: readonly EmailKind[]) => Choice | null;
} {
  const fields: Fields = [];
  const { marketing, kinds, wording } = input ?? {};
  const source = input?.source ?? 'account';
  if (!isCustomerConsentSource(source)) fields.push({ path: 'source', code: 'one-of' });
  const from = source === 'sign-up' ? 'sign-up' : 'account';

  if (kinds === undefined) {
    if (marketing === undefined) fields.push({ path: 'marketing', code: 'required' });
    else if (typeof marketing !== 'boolean') fields.push({ path: 'marketing', code: 'type' });
    if (wording !== undefined) fields.push({ path: 'wording', code: 'unknown-field' });
    return {
      fields,
      source: from,
      // A customer who already gets some mail keeps the kinds they chose: this says nothing new.
      choose: (held) => {
        const single = SINGLE_CHOICE[from];
        if (marketing !== true) return null;
        return held.length > 0 ? { kinds: held, wording: single.wording } : single;
      },
    };
  }

  if (!kindsEnabled) fields.push({ path: 'kinds', code: 'unknown-field' });
  else if (!isMap(kinds)) fields.push({ path: 'kinds', code: 'type' });
  else {
    const names = Object.keys(kinds);
    if (names.length === 0) fields.push({ path: 'kinds', code: 'required' });
    for (const name of names) {
      if (!isEmailKind(name)) fields.push({ path: `kinds.${name}`, code: 'unknown-field' });
      else if (typeof kinds[name] !== 'boolean')
        fields.push({ path: `kinds.${name}`, code: 'type' });
    }
  }
  // One or the other: a body with both could say two different things.
  if (marketing !== undefined) fields.push({ path: 'marketing', code: 'unknown-field' });
  if (from === 'sign-up') fields.push({ path: 'source', code: 'one-of' });
  if (wording === undefined) fields.push({ path: 'wording', code: 'required' });
  else if (!(KIND_WORDINGS as readonly unknown[]).includes(wording))
    fields.push({ path: 'wording', code: 'one-of' });
  return {
    fields,
    source: from,
    // Only the kinds named change; the others stay as they are held now, not as the page saw them.
    choose: (held) => {
      const wanted = kinds as Readonly<Partial<Record<EmailKind, boolean>>>;
      return {
        kinds: EMAIL_KINDS.filter((kind) => wanted[kind] ?? held.includes(kind)),
        wording: wording as ConsentWording,
      };
    },
  };
}

/** The customer reads their email preferences. */
export async function viewEmailPreferences(
  deps: LegalDependencies,
  context: CallContext,
): Promise<Result<EmailPreferencesView, EmailPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<EmailPreferencesView, EmailPreferencesFailure>(
    context.market,
    async () =>
      ok(viewOf(deps, context, await deps.consents.find(context.market, accountId, EMAIL))),
    { readOnly: true },
  );
}

/**
 * The customer changes their marketing email consent. `marketing` true or false is the one choice
 * for all, with `source`, the screen it was given on (`sign-up`: the unticked box of the sign-up
 * page, sent right after the account was created; `account`: the account page, the default); it
 * covers the kinds that screen's words name. `kinds` changes only the kinds it names, with
 * `wording`, the version of the words shown. Nothing is recorded when nothing changes.
 */
export async function setEmailPreferences(
  deps: LegalDependencies,
  context: CallContext,
  input: EmailPreferencesInput,
): Promise<Result<EmailPreferencesView, EmailPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const { fields, source, choose } = parseChange(
    input,
    deps.policy.emailKindsEnabled(context.market),
  );
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  return deps.unitOfWork.run<EmailPreferencesView, EmailPreferencesFailure>(
    context.market,
    async () => {
      const { record } = await change(deps, context, accountId, EMAIL, source, choose);
      return ok(viewOf(deps, context, record));
    },
    SERIAL,
  );
}

/**
 * Whether marketing of this kind may be sent to this customer account on this channel now (system
 * actor only: the marketing sends are jobs). False when the account never agreed to the kind or
 * withdrew. The channels never stand in for each other. The kinds a customer chose count whether
 * or not the Market still offers the choice.
 */
export async function marketingConsentOf(
  deps: LegalDependencies,
  context: CallContext,
  channel: MarketingChannel,
  input: { readonly accountId: Id<'Account'>; readonly kind: EmailKind },
): Promise<Result<{ readonly granted: boolean }, never>> {
  return deps.unitOfWork.run<{ readonly granted: boolean }, never>(
    context.market,
    async () => {
      const record = await deps.consents.find(context.market, input.accountId, channel);
      return ok({ granted: kindsOf(record).includes(input.kind) });
    },
    { readOnly: true },
  );
}

/** The most accounts one page of {@link marketingAudience} reads. */
export const MAX_AUDIENCE_PAGE = 500;

export interface MarketingAudiencePage {
  /** The accounts of this page that agreed to the kind, by id; may be empty before the end. */
  readonly accountIds: readonly Id<'Account'>[];
  /** Where the next page starts; null at the end. */
  readonly nextAfter: Id<'Account'> | null;
}

/**
 * One page of the customer accounts that agree now to marketing of a kind on a channel, by the same
 * rule as {@link marketingConsentOf}. Ids only. The send still asks for each account again.
 */
export async function marketingAudience(
  deps: LegalDependencies,
  context: CallContext,
  channel: MarketingChannel,
  input: {
    readonly kind: EmailKind;
    readonly after: Id<'Account'> | null;
    readonly limit: number;
  },
): Promise<Result<MarketingAudiencePage, never>> {
  const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_AUDIENCE_PAGE);
  return deps.unitOfWork.run<MarketingAudiencePage, never>(
    context.market,
    async () => {
      const rows = await deps.consents.grantedPage(context.market, channel, input.after, limit);
      return ok({
        accountIds: rows
          .filter((row) => kindsOf(row).includes(input.kind))
          .map((row) => row.accountId),
        nextAfter: rows.length < limit ? null : (rows.at(-1)?.accountId ?? null),
      });
    },
    { readOnly: true },
  );
}

/** The longest time {@link newMarketingEmailAgreements} looks at. */
export const MAX_AGREEMENT_WINDOW_HOURS = 31 * 24;

/**
 * One page of the customer accounts that agreed to marketing email for the first time from `from`
 * until before `to` and agree to the kind now. An account that had agreed before, withdrew and
 * agrees again is not in it, nor one that only changed its kinds: their history shows the earlier
 * agreement. Ids only.
 */
export async function newMarketingEmailAgreements(
  deps: LegalDependencies,
  context: CallContext,
  input: {
    readonly kind: EmailKind;
    readonly from: Temporal.Instant;
    readonly to: Temporal.Instant;
    readonly after: Id<'Account'> | null;
    readonly limit: number;
  },
): Promise<Result<MarketingEmailAudiencePage, { readonly code: 'validation.failed' }>> {
  const { from, to } = input;
  const length = to.epochMilliseconds - from.epochMilliseconds;
  if (length <= 0 || length > MAX_AGREEMENT_WINDOW_HOURS * 3_600_000) {
    return err({ code: 'validation.failed' });
  }
  const limit = Math.min(Math.max(Math.trunc(input.limit), 1), MAX_AUDIENCE_PAGE);
  return deps.unitOfWork.run<MarketingEmailAudiencePage, never>(
    context.market,
    async () => {
      const { market } = context;
      const rows = await deps.consents.grantedPage(market, EMAIL, input.after, limit, { from, to });
      const agreed = rows
        .filter((row) => kindsOf(row).includes(input.kind))
        .map((row) => row.accountId);
      const earlier = await deps.consents.agreedBefore(market, EMAIL, agreed, from);
      return ok({
        accountIds: agreed.filter((accountId) => !earlier.has(accountId)),
        nextAfter: rows.length < limit ? null : (rows.at(-1)?.accountId ?? null),
      });
    },
    { readOnly: true },
  );
}

/**
 * Withdraws the marketing email consent, every kind of it, of the account named by a verified unsubscribe link
 * (notifications checks the link's signature before it calls). Answers whether anything changed;
 * a second click changes nothing and is not an error.
 */
export async function withdrawMarketingEmailByLink(
  deps: LegalDependencies,
  context: CallContext,
  input: { readonly accountId: Id<'Account'> },
): Promise<Result<{ readonly withdrawn: boolean }, never>> {
  return deps.unitOfWork.run<{ readonly withdrawn: boolean }, never>(
    context.market,
    async () => {
      const { changed } = await change(
        deps,
        context,
        input.accountId,
        EMAIL,
        'unsubscribe-link',
        () => null,
      );
      return ok({ withdrawn: changed });
    },
    SERIAL,
  );
}

// Notifications on a phone or computer (marketing plan PR 5.5). One consent for the account, given
// with the switch of any of its devices; notifications keeps the devices and calls these.

/** Whether the signed-in customer agreed to marketing notifications on their devices. */
export async function viewPushConsent(
  deps: LegalDependencies,
  context: CallContext,
): Promise<Result<{ readonly granted: boolean }, { readonly code: 'access.denied' }>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<{ readonly granted: boolean }, never>(
    context.market,
    async () => {
      const record = await deps.consents.find(context.market, accountId, PUSH);
      return ok({ granted: record?.granted === true });
    },
    { readOnly: true },
  );
}

/**
 * The signed-in customer agrees to marketing notifications, or takes that back. Agreeing names the
 * version of the words that were shown; any other version is refused, so a page of an old release
 * never records words the customer did not read.
 */
export async function setPushConsent(
  deps: LegalDependencies,
  context: CallContext,
  input: PushConsentInput,
): Promise<Result<{ readonly granted: boolean }, EmailPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  if (input.granted && input.wording !== PUSH_CHOICE.wording) {
    return err({ code: 'validation.failed', fields: [{ path: 'wording', code: 'one-of' }] });
  }
  return deps.unitOfWork.run<{ readonly granted: boolean }, never>(
    context.market,
    async () => {
      await change(deps, context, accountId, PUSH, 'account', () =>
        input.granted ? PUSH_CHOICE : null,
      );
      return ok({ granted: input.granted });
    },
    SERIAL,
  );
}
