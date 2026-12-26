import { Logger } from '@nestjs/common';
import { Temporal, err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { TaxControls } from '../ports/tax-controls';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { RegisterRelookupRequested } from '../../domain/audit';
import {
  parseBusinessIdentifier,
  type NormalisedIdentifier,
} from '../../domain/business-identifier';
import {
  registerStateOf,
  replacesOnRelookup,
  type RegisterOutcome,
  type RegisterState,
} from '../../domain/register-check';
import type { DraftPart, SellerFile } from '../../domain/seller-file';
import type {
  AccessUnavailable,
  RequestThrottled,
  SellersUnavailable,
} from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { BusinessIdentifierSchemes } from '../ports/business-identifier-scheme';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { checkedAnswerOf, recordTaxCheck, sameIndex } from '../tax-registration/tax-standing';
import {
  askAndCompare,
  logAnswer,
  lookupPlanOf,
  reserveReviewerLookupQuota,
  writeResult,
  type LookupLimitReached,
  type LookupPlan,
  type LookupRun,
  type RegisterLookupDependencies,
} from './register-lookup';

const logger = new Logger('SellersRegisterRelookup');

/** The seller whose number is asked again: from the path of the admin route. */
export interface RegisterRelookupInput {
  readonly sellerId?: unknown;
}

/** Whose number may be asked: a seller still at sign-up, or an approved one. */
export type RelookupStage = 'application' | 'approved';

/** What the register said this time and where the number stands now. Never a register value. */
export interface RegisterRelookup {
  readonly answer: RegisterOutcome;
  readonly state: RegisterState;
}

export type RegisterRelookupFailure =
  | FileNotFound
  | SellersUnavailable
  | AccessUnavailable
  | LookupLimitReached
  | RequestThrottled
  | { readonly code: 'access.denied' }
  /** The Market has no register lookup: the reviewer records a manual check. */
  | { readonly code: 'review.no-register-lookup' }
  /** The file holds no number of the Market's scheme. */
  | { readonly code: 'file.incomplete'; readonly missing: readonly DraftPart[] }
  /** The seller is approved, or for the approved stage is not. */
  | { readonly code: 'seller-access.wrong-state' }
  | { readonly code: 'file.decision-in-progress' }
  /** While the register was asked, the seller saved another number or a newer answer was stored. */
  | { readonly code: 'conflict.stale' };

export interface RegisterRelookupDependencies extends RegisterLookupDependencies {
  readonly identifierSchemes: BusinessIdentifierSchemes;
  readonly revisions: BusinessFileRevisionRepository;
  readonly taxRecords: TaxRegistrationStore;
  readonly taxControls: TaxControls;
  readonly audit: AuditWriter;
}

/**
 * An admin asks the register again for the number a seller's file holds now. In order:
 *
 * 1. one read-only unit reads the file; every refusal that needs no call comes before a quota;
 * 2. the admin's limit and the Market's budget are reserved before the call, fail closed;
 * 3. the number is opened on the server for the call only, never answered or logged; the register
 *    is asked outside any unit, always, whatever the age of the stored result;
 * 4. one read-write unit stores the answer, what it says about the seller's tax answer (ADR-0073
 *    decision 3.1) and the audit row `sellers.register.relookup-requested` together, under the
 *    file's lock, so calls for one seller store one after the other and an older answer never
 *    replaces a newer one. A register that could not be reached leaves an earlier answer as it is
 *    (`replacesOnRelookup`); the attempt is audited and logged all the same.
 */
export async function relookupRegister(
  deps: RegisterRelookupDependencies,
  context: CallContext,
  input: RegisterRelookupInput,
  stage: RelookupStage,
): Promise<Result<RegisterRelookup, RegisterRelookupFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const { accountId } = actor;
  const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
  const sellerId = parsed.value;
  const { unitOfWork, files, clock } = deps;

  let plan: LookupPlan | null;
  let file;
  try {
    const read = await unitOfWork.run(
      market,
      async () => ok(await files.findById(market, sellerId)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'sellers.unavailable' });
    file = read.value;
    plan = lookupPlanOf(deps, market);
  } catch (error) {
    return unavailable(context, 'read-failed', error);
  }
  if (file === null) return err({ code: 'file.not-found' });
  if (plan === null) return err({ code: 'review.no-register-lookup' });
  if (file.state.hasApprovedRevision !== (stage === 'approved')) {
    return err({ code: 'seller-access.wrong-state' });
  }
  if (file.state.decisionIntent !== null) return err({ code: 'file.decision-in-progress' });
  let snapshotAt = clock.now();
  if (Temporal.Instant.compare(snapshotAt, file.state.lastChangedAt) < 0) {
    snapshotAt = file.state.lastChangedAt;
  }

  const scheme = deps.identifierSchemes.schemeOf(market);
  if (scheme === null) return err({ code: 'sellers.unavailable' });
  const saved = file.state.draft.identifier;
  if (saved === null || saved.scheme !== scheme.scheme) {
    return err({ code: 'file.incomplete', missing: ['identifier'] });
  }

  const quota = await reserveReviewerLookupQuota(deps, context, accountId, plan.settings);
  if (!quota.ok) return quota;

  let identifier: NormalisedIdentifier;
  try {
    const opened = await deps.cipher.open(market, sellerId, 'identifier', saved.sealed);
    if (!opened.ok) return err({ code: 'sellers.unavailable' });
    const value = parseBusinessIdentifier(opened.value, scheme);
    if (!value.ok) return err({ code: 'file.incomplete', missing: ['identifier'] });
    identifier = value.value.value;
  } catch (error) {
    return unavailable(context, 'open-failed', error);
  }

  const run: LookupRun = {
    sellerId,
    scheme: scheme.scheme,
    identifier,
    index: saved.index,
    file,
    snapshotAt,
    by: { kind: 'reviewer', accountId },
  };
  return askAndStore(deps, context, plan, run);
}

async function askAndStore(
  deps: RegisterRelookupDependencies,
  context: CallContext,
  plan: LookupPlan,
  run: LookupRun,
): Promise<Result<RegisterRelookup, RegisterRelookupFailure>> {
  const { market } = context;
  const { unitOfWork, registerChecks, audit, clock } = deps;
  const { sellerId, index } = run;
  const maxAge = plan.settings.maxResultAgeDays;
  try {
    const compared = await askAndCompare(deps, context, plan, run);
    const differenceDays = await deps.taxControls.differenceDays(context);
    const stored = await unitOfWork.run(market, async () => {
      const latest = await lockedFile(deps, market, sellerId);
      if (latest === null) return err({ code: 'conflict.stale' as const });
      const now = clock.now();
      const before = await registerChecks.find(market, sellerId, index);
      // An answer stored since this call began is newer than this one: it stays.
      const superseded =
        before !== null && Temporal.Instant.compare(before.checkedAt, run.snapshotAt) > 0;
      const replaces = !superseded && replacesOnRelookup(before, compared.outcome);
      const after = replaces ? await writeResult(deps, market, run, compared, now) : before;
      if (!replaces) await logAnswer(deps, market, run, compared, now);
      const answer = superseded ? null : await checkedAnswerOf(deps, market, sellerId, now);
      if (
        answer !== null &&
        !(await recordTaxCheck(
          deps.taxRecords,
          market,
          sellerId,
          answer,
          index,
          compared.tax.registered,
          now,
          differenceDays,
        ))
      ) {
        return err({ code: 'conflict.stale' as const });
      }
      const basis = latest.state;
      const taxDiffers =
        answer !== null &&
        compared.tax.registered !== null &&
        compared.tax.registered !== answer.registered;
      const stateOf = (check: typeof before): RegisterState =>
        registerStateOf(check, now, maxAge, basis.lastChangedAt, basis.version);
      const state = stateOf(after);
      await audit.record(
        context,
        RegisterRelookupRequested.entry(sellerId, {
          before: { state: stateOf(before) },
          after: { answer: compared.outcome, state },
        }),
      );
      return ok({
        state,
        current: !superseded && sameIndex(basis.draft.identifier?.index ?? null, index),
        decided: basis.hasApprovedRevision || basis.decisionIntent !== null,
        taxDiffersDuringDecision: taxDiffers && basis.decisionIntent !== null,
      });
    });
    if (!stored.ok) {
      notStored(context, run, stored.error.code);
      return stored;
    }
    if (stored.value.decided && stored.value.state === 'negative') {
      // The approval began on the earlier answer while the register was asked: someone looks at it.
      logger.warn({
        msg: 'sellers.register-relookup.negative-during-decision',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    if (stored.value.taxDiffersDuringDecision) {
      // The difference and its deadline are kept; the approval that had begun is not held by it.
      logger.warn({
        msg: 'sellers.register-relookup.tax-differs-during-decision',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    // The page shows another number, or a newer answer, by now.
    if (!stored.value.current) return err({ code: 'conflict.stale' });
    return ok({ answer: compared.outcome, state: stored.value.state });
  } catch (error) {
    notStored(context, run, 'failed');
    return unavailable(context, 'failed', error);
  }
}

/** The file as it is now, its row locked for the rest of the open unit; null when it keeps changing. */
export async function lockedFile(
  deps: Pick<RegisterRelookupDependencies, 'files'>,
  market: MarketContext,
  sellerId: Id<'Seller'>,
): Promise<SellerFile | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const file = await deps.files.findById(market, sellerId);
    if (file === null) return null;
    if (await deps.files.hold(market, file)) return file;
  }
  return null;
}

/** The number was opened and sent but no audit row was written: the log says who and for whom. */
function notStored(context: CallContext, run: LookupRun, reason: string): void {
  logger.error({
    msg: 'sellers.register-relookup.not-audited',
    reason,
    sellerId: run.sellerId,
    accountId: run.by.accountId,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

function unavailable(
  context: CallContext,
  step: string,
  error: unknown,
): Result<never, SellersUnavailable> {
  // The error's class only: its message may quote a value.
  logger.error({
    msg: `sellers.register-relookup.${step}`,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'sellers.unavailable' });
}
