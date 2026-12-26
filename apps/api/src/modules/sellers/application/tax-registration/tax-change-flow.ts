import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import { secondAdminIssue } from '../../../settings';
import type { TaxControls } from '../ports/tax-controls';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { BusinessFileRevision } from '../../domain/business-file-revision';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import type { SellerTaxProfile, TaxRefused } from '../../domain/tax-registration';
import type { RegisterCheck } from '../../domain/register-check';
import { registerTaxAnswerOf, standingFor } from '../../domain/tax-registration-standing';
import type { AccessUnavailable, SellersUnavailable } from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { TaxEvidenceFile } from '../ports/tax-evidence';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxRegistrationDraft, TaxRegistrationStore } from '../ports/tax-registration.store';
import { adminOnly } from '../service-areas/area-editor';
import { firstPeriodIdOf, taxHoldOf } from './tax-standing';

// What the use cases of an admin's tax registration change share (tax section PR 0.5; ADR-0073
// decisions 2.6, 2.7, 3.1, 3.3 and 10): who may ask, which seller, and what a change speaks about.

/** How long a prepared change waits for its two-step code. */
export const TAX_DRAFT_MINUTES = 30;
export const MIN_TAX_REASON_CHARS = 10;
export const MAX_TAX_REASON_CHARS = 500;

export interface FieldProblem {
  readonly path: string;
  readonly code: string;
}

export type TaxChangeFailure =
  | FileNotFound
  | AccessUnavailable
  | SellersUnavailable
  | TaxRefused
  | { readonly code: 'access.denied' }
  /** The seller is not at the stage this change is for. */
  | { readonly code: 'seller-access.wrong-state' }
  /** A file is not there, is another admin's, or was used by another change. */
  | { readonly code: 'tax.evidence-not-found' }
  /** The prepared change is gone: used, older than 30 minutes, or another admin's. */
  | { readonly code: 'tax.draft-not-found' }
  /** A second admin is required, and this change has no step for one (ADR-0073 decision 10.2). */
  | { readonly code: 'tax.second-admin-no-step' }
  /** The tax registration, the business number or the register's answer changed since then. */
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] };

/** The seller of the path for an admin of this Market, never in an acting-as session. */
export function adminOnSeller(
  context: CallContext,
  sellerId: unknown,
): Result<
  { readonly accountId: Id<'Account'>; readonly sellerId: Id<'Seller'> },
  FileNotFound | { readonly code: 'access.denied' }
> {
  const accountId = adminOnly(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const parsed = typeof sellerId === 'string' ? parseId<'Seller'>(sellerId) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
  return ok({ accountId: accountId as Id<'Account'>, sellerId: parsed.value });
}

/** What the two-step code is given for: the stored draft and the version it was prepared on. */
export const taxDraftSubject = (
  draft: Pick<TaxRegistrationDraft, 'id' | 'profileVersion'>,
): string => `${draft.id}:${draft.profileVersion}`;

/** The seller as a change needs it, read in the open unit. */
export interface TaxSubject {
  readonly profile: SellerTaxProfile;
  readonly approved: BusinessFileRevision | null;
  readonly pending: BusinessFileRevision | null;
}

export async function taxSubjectOf(
  deps: {
    readonly revisions: BusinessFileRevisionRepository;
    readonly taxProfiles: TaxProfileRepository;
  },
  market: MarketContext,
  sellerId: Id<'Seller'>,
): Promise<TaxSubject | null> {
  const profile = await deps.taxProfiles.findBySellerId(market, sellerId);
  if (profile === null) return null;
  const approved = await deps.revisions.findApproved(market, sellerId);
  const pending = approved === null ? await deps.revisions.findPending(market, sellerId) : null;
  return { profile, approved, pending };
}

/**
 * What the register had said when the change was prepared. The code covers what the admin saw, so a
 * check made since then makes the prepared change useless.
 */
export interface RegisterBasis {
  /** Of the answer in force or under review; 0 while it has none. */
  readonly standingVersion: number;
  readonly checkedAt: Temporal.Instant | null;
}

/** The register's side of a seller, read in the open unit before anything is changed. */
export interface RegisterSide extends RegisterBasis {
  readonly check: RegisterCheck | null;
  /** The answer in force, or the one of the application under review. */
  readonly answered: boolean | null;
  /** What the register is known to say; null when it did not. */
  readonly register: boolean | null;
}

export async function registerSideOf(
  deps: {
    readonly taxRecords: TaxRegistrationStore;
    readonly registerChecks: RegisterCheckRepository;
  },
  market: MarketContext,
  sellerId: Id<'Seller'>,
  { approved, pending, profile }: TaxSubject,
  now: Temporal.Instant,
): Promise<RegisterSide> {
  const index = (approved ?? pending)?.identifierIndex ?? null;
  const period = approved === null ? null : profile.asOf(now);
  const periodId =
    approved !== null ? (period?.id ?? null) : pending === null ? null : firstPeriodIdOf(pending);
  const answered =
    approved !== null
      ? (period?.registeredForIndirectTax ?? null)
      : (pending?.taxRegistration?.registered ?? null);
  const standing =
    periodId === null ? null : await deps.taxRecords.standing(market, sellerId, periodId);
  const check = index === null ? null : await deps.registerChecks.find(market, sellerId, index);
  return {
    standingVersion: standing?.version ?? 0,
    checkedAt: check?.checkedAt ?? null,
    check,
    answered,
    register: registerTaxAnswerOf(check, answered),
  };
}

export const sameBasis = (a: RegisterBasis, b: RegisterBasis): boolean =>
  a.standingVersion === b.standingVersion &&
  a.checkedAt?.epochMilliseconds === b.checkedAt?.epochMilliseconds;

/** An answer an admin may confirm as it stands. */
export interface ConfirmableAnswer {
  readonly periodId: Id<'TaxRegistrationPeriod'>;
  readonly registered: boolean;
  readonly zone: string;
  readonly index: IdentifierIndexKey;
}

/**
 * The answer a confirmation is about: the period in force of an approved seller, or the answer of the
 * application under review. It must be the one the admin saw, and not settled already.
 */
export async function confirmableAnswer(
  store: TaxRegistrationStore,
  market: MarketContext,
  sellerId: Id<'Seller'>,
  subject: TaxSubject,
  target: Id<'TaxRegistrationPeriod'>,
  check: RegisterCheck | null,
  now: Temporal.Instant,
): Promise<Result<ConfirmableAnswer, TaxChangeFailure>> {
  const { approved, pending, profile } = subject;
  const revision = approved ?? pending;
  if (revision === null || revision.identifierIndex === null) {
    return err({ code: 'seller-access.wrong-state' });
  }
  const period = approved === null ? null : profile.asOf(now);
  const answer =
    approved === null
      ? pending!.taxRegistration === null
        ? null
        : { periodId: firstPeriodIdOf(pending!), registered: pending!.taxRegistration.registered }
      : period === null
        ? null
        : { periodId: period.id, registered: period.registeredForIndirectTax };
  if (answer === null) return err({ code: 'tax.period-not-found' });
  if (answer.periodId !== target) return err({ code: 'conflict.stale' });
  const { identifierIndex: index } = revision;
  const stored = await store.standing(market, sellerId, target);
  const standing = standingFor(stored, target, index);
  const held = approved === null && taxHoldOf(pending!, stored, check);
  if (standing.settled !== null && standing.difference === null && !held) {
    return err({ code: 'tax.registration-unchanged' });
  }
  return ok({ ...answer, zone: revision.operatingTimezone, index });
}

/** The account's own files of this seller that no change has used; all of them, or none. */
export const usableEvidence = (
  files: readonly TaxEvidenceFile[],
  ids: readonly Id<'TaxEvidenceFile'>[],
  accountId: Id<'Account'>,
): boolean =>
  files.length === ids.length &&
  files.every((file) => file.changeId === null && file.uploadedBy === accountId);

/**
 * While a second admin is required, a change of a seller's tax registration is refused: the admin who
 * prepares it is the one who applies it, and the page has no step for another one yet. Read before the
 * unit (units do not nest); a rule that cannot be read counts as on.
 */
export async function secondAdminMissing(
  deps: { readonly taxControls: Pick<TaxControls, 'secondAdmin'> },
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<boolean> {
  return secondAdminIssue(await deps.taxControls.secondAdmin(context), accountId, null) !== null;
}

const logger = new Logger('SellersTaxRegistration');

/** One line per call: the outcome code, never a value. */
export function logOutcome(
  context: CallContext,
  name: string,
  result: Result<unknown, { readonly code: string }>,
): void {
  logger.log({
    msg: name,
    code: result.ok ? 'done' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/** A fault: the error's class only, because its message may quote a value. */
export function taxUnavailable(
  context: CallContext,
  step: string,
  error: unknown,
): Result<never, SellersUnavailable> {
  logger.error({
    msg: `sellers.tax-registration.${step}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'sellers.unavailable' });
}
