import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { FoodPreferencesRemoved, FoodPreferencesSaved } from '../domain/audit';
import type { FieldProblem } from '../domain/address';
import {
  FOOD_CONSENT_VERSION,
  parseFoodConsent,
  parseFoodPreferences,
  type AvoidedAllergen,
  type FoodConsentSource,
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

/** The signed-in customer's account; null for any other actor (fail closed). */
function customerOf(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  return actor.kind === 'authenticated' && actor.population === 'customer' ? actor.accountId : null;
}

const NOT_SAVED: FoodPreferencesAnswer = { saved: false, consentVersion: FOOD_CONSENT_VERSION };

async function openRecord(
  deps: FoodPreferencesDependencies,
  context: CallContext,
  record: FoodPreferencesRecord,
): Promise<FoodPreferencesAnswer> {
  const opened = await deps.foodCipher.open(context.market, record.accountId, record.sealed);
  if (!opened.ok) return NOT_SAVED;
  return {
    saved: true,
    allergens: opened.value.allergens,
    diets: opened.value.diets,
    consentVersion: record.consentVersion,
    consentSource: record.consentSource,
    consentedAt: record.consentedAt,
    updatedAt: record.updatedAt,
  };
}

/** The customer reads their own food preferences. */
export async function viewFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
): Promise<Result<FoodPreferencesAnswer, FoodPreferencesFailure>> {
  const accountId = customerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const record = await deps.unitOfWork.run<FoodPreferencesRecord | null, FoodPreferencesFailure>(
    context.market,
    async () => ok(await deps.foodPreferences.find(context.market, accountId)),
    { readOnly: true },
  );
  if (!record.ok) return record;
  if (record.value === null) return ok(NOT_SAVED);
  return ok(await openRecord(deps, context, record.value));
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
  const sealed = await deps.foodCipher.seal(context.market, accountId, content.value);
  if (!sealed.ok) return err({ code: 'access.denied' });

  const now = deps.clock.now();
  return deps.unitOfWork.run<FoodPreferencesAnswer, FoodPreferencesFailure>(
    context.market,
    async () => {
      await deps.foodPreferences.lockAccount(context.market, accountId);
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
            consentVersion: FOOD_CONSENT_VERSION,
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
 * The signed-in customer's own profile for another module (cart warning, assistant; DA4 and
 * later): `none` when there is none. Any failure is refused and the caller fails closed (it says
 * it cannot check, never "no clash").
 */
export async function ownFoodPreferences(
  deps: FoodPreferencesDependencies,
  context: CallContext,
): Promise<Result<OwnFoodPreferences, OwnFoodPreferencesRefusal>> {
  const viewed = await viewFoodPreferences(deps, context);
  if (!viewed.ok) {
    return err(
      viewed.error.code === 'access.denied'
        ? { code: 'access.denied' }
        : { code: 'customers.unavailable' },
    );
  }
  return ok(
    viewed.value.saved
      ? { status: 'saved', allergens: viewed.value.allergens, diets: viewed.value.diets }
      : { status: 'none' },
  );
}
