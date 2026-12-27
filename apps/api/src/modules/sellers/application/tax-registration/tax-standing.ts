import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BusinessFileRevision } from '../../domain/business-file-revision';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type { RegisterCheck } from '../../domain/register-check';
import {
  holdsApproval,
  registerTaxAnswerOf,
  standingAfterCheck,
  standingFor,
  type TaxRegistrationStanding,
} from '../../domain/tax-registration-standing';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';

// How the standing of a tax period follows the register (ADR-0073 decisions 3.1 and 3.3), shared by
// the approval, the reviewer's and the admin's "ask again" and the admin's changes. Every function
// runs in the open unit of its caller.

/** The first period takes the id of the revision that carried the answer (ADR-0071 decision 4). */
export const firstPeriodIdOf = (
  revision: Pick<BusinessFileRevision, 'id'>,
): Id<'TaxRegistrationPeriod'> => revision.id as string as Id<'TaxRegistrationPeriod'>;

export const sameIndex = (a: IdentifierIndexKey | null, b: IdentifierIndexKey | null): boolean =>
  a !== null && b !== null && Buffer.from(a).equals(Buffer.from(b));

/**
 * Whether a difference with the register holds the approval of this pending revision. The page and
 * the decision both ask here, so they never disagree.
 */
export function taxHoldOf(
  revision: Pick<BusinessFileRevision, 'id' | 'identifierIndex' | 'taxRegistration' | 'register'>,
  stored: TaxRegistrationStanding | null,
  check: RegisterCheck | null,
): boolean {
  const { identifierIndex: index } = revision;
  if (index === null) return false;
  return holdsApproval({
    registered: revision.taxRegistration?.registered ?? null,
    standing: stored === null ? null : standingFor(stored, firstPeriodIdOf(revision), index),
    differedAtSubmission: revision.register.mismatches.includes('indirect-tax-registration'),
    check,
  });
}

/** The period a check of a seller speaks about now, with the answer it is compared to. */
export interface CheckedTaxAnswer {
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly registered: boolean;
  readonly identifierIndex: IdentifierIndexKey | null;
}

/**
 * The answer a check speaks about: the period in force of an approved seller, else the answer of the
 * application under review. Null when there is none.
 */
export async function checkedAnswerOf(
  deps: {
    readonly revisions: BusinessFileRevisionRepository;
    readonly taxProfiles: TaxProfileRepository;
  },
  market: MarketContext,
  sellerId: Id<'Seller'>,
  now: Temporal.Instant,
): Promise<CheckedTaxAnswer | null> {
  const approved = await deps.revisions.findApproved(market, sellerId);
  if (approved !== null) {
    const profile = await deps.taxProfiles.findBySellerId(market, sellerId);
    const period = profile?.asOf(now) ?? null;
    return period === null
      ? null
      : {
          periodId: period.id,
          registered: period.registeredForIndirectTax,
          identifierIndex: approved.identifierIndex,
        };
  }
  const pending = await deps.revisions.findPending(market, sellerId);
  if (pending === null || pending.taxRegistration === null) return null;
  return {
    periodId: firstPeriodIdOf(pending),
    registered: pending.taxRegistration.registered,
    identifierIndex: pending.identifierIndex,
  };
}

/** `stale`: another unit wrote the standing first. `opened`: this check opened a difference. */
export type RecordedTaxCheck = 'recorded' | 'opened' | 'stale';

/** Writes what one check says about the answer. */
export async function recordTaxCheck(
  store: TaxRegistrationStore,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  answer: CheckedTaxAnswer,
  index: IdentifierIndexKey,
  register: boolean | null,
  at: Temporal.Instant,
  differenceDays: number,
): Promise<RecordedTaxCheck> {
  // The register was asked about another number than the answer stands on.
  if (!sameIndex(answer.identifierIndex, index)) return 'recorded';
  const { periodId, registered } = answer;
  const before = standingFor(await store.standing(market, sellerId, periodId), periodId, index);
  const next = standingAfterCheck(before, { register, registered }, at, differenceDays);
  if (!(await store.saveStanding(market, sellerId, next))) return 'stale';
  return before.difference === null && next.difference !== null ? 'opened' : 'recorded';
}

/**
 * Gives the first period of an approved seller its standing from the check the application was
 * judged on, unless a later check or an admin already wrote one under the same id.
 */
export async function seedStanding(
  store: TaxRegistrationStore,
  market: MarketContext,
  revision: BusinessFileRevision,
  check: RegisterCheck | null,
  differenceDays: number,
): Promise<boolean> {
  const { sellerId, identifierIndex: index, taxRegistration: answer } = revision;
  if (index === null || answer === null || check === null) return true;
  const periodId = firstPeriodIdOf(revision);
  if ((await store.standing(market, sellerId, periodId)) !== null) return true;
  const { registered } = answer;
  const recorded = await recordTaxCheck(
    store,
    market,
    sellerId,
    { periodId, registered, identifierIndex: index },
    index,
    registerTaxAnswerOf(check, registered),
    check.checkedAt,
    differenceDays,
  );
  return recorded !== 'stale';
}
