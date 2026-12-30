import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { FoodPreferencesRemoved, FoodPreferencesSaved } from '../domain/audit';
import type { FieldProblem } from '../domain/address';
import {
  FOOD_CONSENT_VERSION,
  consentCovers,
  parseFoodConsent,
  parseFoodPreferences,
  type AvoidedAllergen,
  type FoodConsentSource,
  type FoodProfilePurpose,
} from '../domain/food-preferences';
import type { OwnFoodPreferences } from '../contracts/customers-read.facade';
import type {
  FoodPreferencesCipher,
  FoodPreferencesRecord,
  FoodPreferencesRepository,
} from './ports/food-preferences.repository';

// The buyer's food preferences (diet and allergen plan, DA5; decisions ت۷ and P3). A signed-in
// customer reads, saves and removes their own profile; a save needs the explicit consent of the
// current text (`consent: true` with its version), and removing the profile withdraws it. Guests
// keep nothing (the assistant holds a guest's preferences only in its conversation). Every write
// takes the account's customer-data lock first, the lock the erasure takes, so a save never
// outlives an erasure. No code of the profile reaches a log, an event, an audit row or an error;
// the audit row is the consent's evidence (text version, source, first save or not).

export interface FoodPreferencesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly foodPreferences: FoodPreferencesRepository;
  readonly foodCipher: FoodPreferencesCipher;
  readonly clock: Clock;
  readonly audit: AuditWriter;
}

export type FoodPreferencesFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  /** The body did not carry `consent: true` with the current text's version. */
  | { readonly code: 'customers.food-consent-required'; readonly consentVersion: string }
  | { readonly code: 'customers.unavailable' };

/** A saved profile as its owner sees it. */
export interface FoodPreferencesView {
  readonly allergens: readonly AvoidedAllergen[];
  readonly diets: readonly string[];
  readonly consentVersion: string;
  readonly consentSource: FoodConsentSource;
  readonly consentedAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/**
 * The read: `saved` false when the buyer has no profile (never saved, removed, or unreadable after
 * an erasure), with the consent text version a save must name.
 */
export type FoodPreferencesAnswer =
  | { readonly saved: false; readonly consentVersion: string }
  | ({ readonly saved: true } & FoodPreferencesView);

export type FoodPreferencesInput = Readonly<Record<string, unknown>>;

/** The refusals of the read another module asks (the gate adds its own). */
export type OwnFoodPreferencesRefusal =
  { readonly code: 'access.denied' } | { readonly code: 'customers.unavailable' };

export type { OwnFoodPreferences };

/**
 * The signed-in customer's account; null for any other actor (fail closed), and for an acting-as
 * session (the reserved `actingAs` marker, identity design 3.4): health-related data is never
 * read or changed by staff acting as the buyer.
 */
function customerOf(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'customer') return null;
  if (Object.hasOwn(actor, 'actingAs')) {
    const marker = (actor as { readonly actingAs?: unknown }).actingAs;
    if (marker !== null && marker !== undefined) return null;
  }
  return actor.accountId;
}

const NOT_SAVED: FoodPreferencesAnswer = { saved: false, consentVersion: FOOD_CONSENT_VERSION };

/** The stored row, opened: `unreadable` when the key was destroyed (the account is erased). */
type Opened =
  | { readonly kind: 'none' }
  | { readonly kind: 'unreadable' }
  /** The kept consent does not cover the purpose: the content was never opened. */
  | { readonly kind: 'consent-outdated' }
  | {
      readonly kind: 'saved';
      readonly answer: FoodPreferencesAnswer & { readonly saved: true };
      readonly intact: boolean;
    };

async function readOwn(
  deps: FoodPreferencesDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  /** Set when another module asks; the owner's own view needs no purpose. */
  purpose: FoodProfilePurpose | null = null,
): Promise<Result<Opened, FoodPreferencesFailure>> {
  const record = await deps.unitOfWork.run<FoodPreferencesRecord | null, FoodPreferencesFailure>(
    context.market,
    async () => ok(await deps.foodPreferences.find(context.market, accountId)),
    { readOnly: true },
  );
  if (!record.ok) return record;
  if (record.value === null) return ok({ kind: 'none' });
  const row = record.value;
  if (purpose !== null && !consentCovers(row.consentVersion, purpose)) {
    return ok({ kind: 'consent-outdated' });
  }
  const opened = await deps.foodCipher.open(context.market, row.accountId, row.sealed);
  if (!opened.ok) return ok({ kind: 'unreadable' });
  return ok({
    kind: 'saved',
    intact: opened.value.intact,
    answer: {
      saved: true,
      allergens: opened.value.content.allergens,
      diets: opened.value.content.diets,
      consentVersion: row.consentVersion,
      consentSource: row.consentSource,
      consentedAt: row.consentedAt,
      updatedAt: row.updatedAt,
    },
  });
}

/**
 * The customer reads their own food preferences. A profile whose key was destroyed reads as
 * nothing kept; one with a code the lists no longer know shows what is left (the owner re-saves).
 */
export async function viewFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
): Promise<Result<FoodPreferencesAnswer, FoodPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const opened = await readOwn(deps, context, accountId);
  if (!opened.ok) return opened;
  return ok(opened.value.kind === 'saved' ? opened.value.answer : NOT_SAVED);
}

/**
 * The customer saves their food preferences with consent: the whole profile is replaced. The
 * consent is checked before the content, so a body without it never has its codes looked at.
 */
export async function saveFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
  input: FoodPreferencesInput,
): Promise<Result<FoodPreferencesAnswer, FoodPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const consent = parseFoodConsent(input);
  if (consent === null) {
    return err({ code: 'customers.food-consent-required', consentVersion: FOOD_CONSENT_VERSION });
  }
  const content = parseFoodPreferences(input);
  if (!content.ok) return err({ code: 'validation.failed', fields: content.error });

  const now = deps.clock.now();
  return deps.unitOfWork.run<FoodPreferencesAnswer, FoodPreferencesFailure>(
    context.market,
    async () => {
      await deps.foodPreferences.lockAccount(context.market, accountId);
      // Sealed under the lock: once the erasure has destroyed the key, a save that waited for the
      // lock is refused here instead of leaving a row behind.
      const sealed = await deps.foodCipher.seal(context.market, accountId, content.value);
      if (!sealed.ok) return err({ code: 'access.denied' } as const);
      const existing = await deps.foodPreferences.find(context.market, accountId);
      const record: FoodPreferencesRecord = {
        accountId,
        sealed: sealed.value,
        consentVersion: consent.version,
        consentSource: consent.source,
        consentedAt: now,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      await deps.foodPreferences.save(context.market, record);
      await deps.audit.record(
        context,
        FoodPreferencesSaved.entry(accountId, {
          after: {
            consentVersion: consent.version,
            consentSource: consent.source,
            firstSave: existing === null,
          },
        }),
      );
      return ok({
        saved: true,
        allergens: content.value.allergens,
        diets: content.value.diets,
        consentVersion: record.consentVersion,
        consentSource: record.consentSource,
        consentedAt: record.consentedAt,
        updatedAt: record.updatedAt,
      });
    },
  );
}

/**
 * The customer removes their food preferences (one click), which withdraws the consent. Removing
 * a profile that does not exist answers the same and writes no audit row.
 */
export async function removeFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
): Promise<Result<FoodPreferencesAnswer, FoodPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<FoodPreferencesAnswer, FoodPreferencesFailure>(
    context.market,
    async () => {
      await deps.foodPreferences.lockAccount(context.market, accountId);
      if (await deps.foodPreferences.remove(context.market, accountId)) {
        await deps.audit.record(context, FoodPreferencesRemoved.entry(accountId, {}));
      }
      return ok(NOT_SAVED);
    },
  );
}

/**
 * The signed-in customer's own profile for another module, for one named purpose: `none` when
 * there is none, and `consent-outdated`, with no code and before anything is opened, when the
 * buyer agreed to a text that does not name this purpose. Any failure is refused and the caller
 * fails closed (it says it cannot check, never "no clash").
 */
export async function ownFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
  purpose: FoodProfilePurpose,
): Promise<Result<OwnFoodPreferences, OwnFoodPreferencesRefusal>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const unavailable = err({ code: 'customers.unavailable' } as const);
  let opened: Result<Opened, FoodPreferencesFailure>;
  try {
    opened = await readOwn(deps, context, accountId, purpose);
  } catch {
    // A store or key failure is never "no profile": the caller cannot check, and says so.
    return unavailable;
  }
  if (!opened.ok) return unavailable;
  const found = opened.value;
  if (found.kind === 'none') return ok({ status: 'none' });
  if (found.kind === 'consent-outdated') return ok({ status: 'consent-outdated' });
  // An unreadable profile or one that lost a code would hide an allergy: fail closed.
  if (found.kind === 'unreadable' || !found.intact) return unavailable;
  return ok({ status: 'saved', allergens: found.answer.allergens, diets: found.answer.diets });
}
