import { Logger } from '@nestjs/common';
import { Temporal, err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_SELLER_FILE_REVIEW } from '../../contracts/permissions';
import { RegisterRelookupRequested } from '../../domain/audit';
import {
  parseBusinessIdentifier,
  type IdentifierIndexKey,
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
import type { BusinessIdentifierSchemes } from '../ports/business-identifier-scheme';
import {
  askAndCompare,
  lookupPlanOf,
  reserveReviewerLookupQuota,
  writeResult,
  type LookupLimitReached,
  type LookupPlan,
  type LookupRun,
  type RegisterLookupDependencies,
} from '../register/register-lookup';

const sameIndex = (a: IdentifierIndexKey | null, b: IdentifierIndexKey): boolean =>
  a !== null && Buffer.from(a).equals(Buffer.from(b));

/** The seller whose number is asked again: from the path of the admin route. */
export interface ReviewRegisterRelookupInput {
  readonly sellerId?: unknown;
}

/** What the register said this time and where the number stands now. Never a register value. */
export interface RegisterRelookup {
  readonly answer: RegisterOutcome;
  readonly state: RegisterState;
}

export type ReviewRegisterRelookupFailure =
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
  /** The seller is approved: the periodic job re-checks approved sellers (slice 11). */
  | { readonly code: 'seller-access.wrong-state' }
  | { readonly code: 'file.decision-in-progress' }
  /** While the register was asked, the seller saved another number or a newer answer was stored. */
  | { readonly code: 'conflict.stale' };

export interface ReviewRegisterRelookupDependencies extends RegisterLookupDependencies {
  readonly identifierSchemes: BusinessIdentifierSchemes;
  readonly audit: AuditWriter;
}

/**
 * `review.register-relookup` (sellers design 6.5, 7.7; seller sign-up PR 2.1b): a reviewer asks
 * the register again for the number the file holds now. It is the only way out of a wrong "not
 * found" besides another number (AC 31), and that answer already closes the submission, so it
 * works on any file that is not approved, submitted or not. Rule `permissions
 * [sellers.seller-file.review]`; the seller id is read with the request's Market, so a seller of
 * another Market, an unknown id and a malformed id are all `file.not-found` (AC 1). In order:
 *
 * 1. one read-only unit reads the file; every refusal that needs no call comes before a quota;
 * 2. the reviewer's limit and the Market's budget are reserved before the call, fail closed;
 * 3. the number is opened on the server for the call only, never answered or logged; the register
 *    is asked outside any unit, always, whatever the age of the stored result;
 * 4. one read-write unit stores the answer and the audit row `sellers.register.relookup-requested`
 *    together, under the file's lock, so calls for one seller store one after the other and an
 *    older answer never replaces a newer one. A register that could not be reached leaves an earlier answer as it is
 *    (`replacesOnRelookup`); the attempt is audited all the same.
 */
export class ReviewRegisterRelookup extends UseCase<
  ReviewRegisterRelookupInput,
  RegisterRelookup,
  ReviewRegisterRelookupFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-register-relookup',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  };

  readonly #logger = new Logger('ReviewRegisterRelookup');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewRegisterRelookupDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewRegisterRelookupInput,
  ): Promise<Result<RegisterRelookup, ReviewRegisterRelookupFailure>> {
    const result = await this.relookup(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.review-register-relookup',
      code: result.ok ? result.value.answer : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async relookup(
    context: CallContext,
    input: ReviewRegisterRelookupInput,
  ): Promise<Result<RegisterRelookup, ReviewRegisterRelookupFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
    const { accountId } = actor;
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId = parsed.value;
    const { unitOfWork, files, clock } = this.deps;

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
      plan = lookupPlanOf(this.deps, market);
    } catch (error) {
      return this.unavailable(context, 'read-failed', error);
    }
    if (file === null) return err({ code: 'file.not-found' });
    if (plan === null) return err({ code: 'review.no-register-lookup' });
    if (file.state.hasApprovedRevision) return err({ code: 'seller-access.wrong-state' });
    if (file.state.decisionIntent !== null) return err({ code: 'file.decision-in-progress' });
    let snapshotAt = clock.now();
    if (Temporal.Instant.compare(snapshotAt, file.state.lastChangedAt) < 0) {
      snapshotAt = file.state.lastChangedAt;
    }

    const scheme = this.deps.identifierSchemes.schemeOf(market);
    if (scheme === null) return err({ code: 'sellers.unavailable' });
    const saved = file.state.draft.identifier;
    if (saved === null || saved.scheme !== scheme.scheme) {
      return err({ code: 'file.incomplete', missing: ['identifier'] });
    }

    const quota = await reserveReviewerLookupQuota(this.deps, context, accountId, plan.settings);
    if (!quota.ok) return quota;

    let identifier: NormalisedIdentifier;
    try {
      const opened = await this.deps.cipher.open(market, sellerId, 'identifier', saved.sealed);
      if (!opened.ok) return err({ code: 'sellers.unavailable' });
      const value = parseBusinessIdentifier(opened.value, scheme);
      if (!value.ok) return err({ code: 'file.incomplete', missing: ['identifier'] });
      identifier = value.value.value;
    } catch (error) {
      return this.unavailable(context, 'open-failed', error);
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
    return this.askAndStore(context, plan, run);
  }

  private async askAndStore(
    context: CallContext,
    plan: LookupPlan,
    run: LookupRun,
  ): Promise<Result<RegisterRelookup, ReviewRegisterRelookupFailure>> {
    const { market } = context;
    const { unitOfWork, registerChecks, audit, clock } = this.deps;
    const { sellerId, index } = run;
    const maxAge = plan.settings.maxResultAgeDays;
    try {
      const compared = await askAndCompare(this.deps, context, plan, run);
      const stored = await unitOfWork.run(market, async () => {
        const latest = await this.lockedFile(market, sellerId);
        if (latest === null) return err({ code: 'conflict.stale' as const });
        const now = clock.now();
        const before = await registerChecks.find(market, sellerId, index);
        // An answer stored since this call began is newer than this one: it stays.
        const superseded =
          before !== null && Temporal.Instant.compare(before.checkedAt, run.snapshotAt) > 0;
        const after =
          !superseded && replacesOnRelookup(before, compared.outcome)
            ? await writeResult(this.deps, market, run, compared, now)
            : before;
        const basis = latest.state;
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
        });
      });
      if (!stored.ok) {
        this.notStored(context, run, stored.error.code);
        return stored;
      }
      if (stored.value.decided && stored.value.state === 'negative') {
        // The approval began on the earlier answer while the register was asked: someone looks at it.
        this.#logger.warn({
          msg: 'sellers.review-register-relookup.negative-during-decision',
          sellerId,
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
      }
      // The page shows another number, or a newer answer, by now.
      if (!stored.value.current) return err({ code: 'conflict.stale' });
      return ok({ answer: compared.outcome, state: stored.value.state });
    } catch (error) {
      this.notStored(context, run, 'failed');
      return this.unavailable(context, 'failed', error);
    }
  }

  /** The file as it is now, its row locked for the rest of the open unit; null when it keeps changing. */
  private async lockedFile(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<SellerFile | null> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const file = await this.deps.files.findById(market, sellerId);
      if (file === null) return null;
      if (await this.deps.files.hold(market, file)) return file;
    }
    return null;
  }

  /** The number was opened and sent but no audit row was written: the log says who and for whom. */
  private notStored(context: CallContext, run: LookupRun, reason: string): void {
    this.#logger.error({
      msg: 'sellers.review-register-relookup.not-audited',
      reason,
      sellerId: run.sellerId,
      accountId: run.by.accountId,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }

  private unavailable(
    context: CallContext,
    step: string,
    error: unknown,
  ): Result<never, SellersUnavailable> {
    // The error's class only: its message may quote a value.
    this.#logger.error({
      msg: `sellers.review-register-relookup.${step}`,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'sellers.unavailable' });
  }
}
