import { Logger } from '@nestjs/common';
import { Temporal, err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import {
  isActingAs,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import {
  parseBusinessIdentifier,
  type NormalisedIdentifier,
} from '../../domain/business-identifier';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import { replacesOnRelookup, type RegisterCheck } from '../../domain/register-check';
import type { DraftFrozen, DraftPart, SellerFile } from '../../domain/seller-file';
import {
  draftRequirementsOf,
  logDraftOutcome,
  reserveRateLimits,
  sellerActorOf,
  type AccessUnavailable,
  type DraftAccessDenied,
  type RequestThrottled,
  type SellersUnavailable,
} from '../draft/draft-support';
import {
  draftSaved,
  isStaleSave,
  type DraftConflict,
  type DraftSaved,
  type FileNotFound,
} from '../draft/draft-view';
import { withdrawPendingOnEdit } from '../draft/withdraw-on-edit';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { BusinessIdentifierSchemes } from '../ports/business-identifier-scheme';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import {
  askAndCompare,
  logAnswer,
  lookupPlanOf,
  recordResult,
  reserveLookupQuota,
  storedAnswerStays,
  writeResult,
  type ComparedAnswer,
  type LookupLimitReached,
  type LookupPlan,
  type LookupRun,
  type RegisterLookupDependencies,
} from '../register/register-lookup';
import {
  registerNameOffer,
  sameNameHash,
  showsRegisterName,
  type RegisterName,
  type RegisterNameDependencies,
} from '../register/register-name';

/** "Yes, this is my business": the version of the file the page shows, never a name. */
export interface MyFileConfirmRegisterNameInput {
  readonly expectedVersion?: number;
  /** The network origin of the request, for the per-origin lookup quota (as `my-file.save-identifier`). */
  readonly origin?: string | null;
}

/**
 * What came of it: `confirmed` (the server wrote the register's name), `shown` (the register's name is
 * not the one that was shown: ask again), `no-name` (the number is active, but there is no name to
 * fill in), `not-matched` (not found or cancelled: one message) or `could-not-be-checked`. In the last
 * three the seller types the name.
 */
export const REGISTER_NAME_RESULTS = [
  'confirmed',
  'shown',
  'no-name',
  'not-matched',
  'could-not-be-checked',
] as const;
export type RegisterNameResult = (typeof REGISTER_NAME_RESULTS)[number];

export interface RegisterNameConfirmed extends DraftSaved {
  readonly result: RegisterNameResult;
  /** The name that was written or has to be confirmed; null for the other results. */
  readonly registerName: RegisterName | null;
}

export type MyFileConfirmRegisterNameFailure =
  /** The Market does not show the register's name, or has no register it can ask. */
  | { readonly code: 'register-name.not-shown' }
  | { readonly code: 'file.incomplete'; readonly missing: readonly DraftPart[] }
  | DraftFrozen
  | LookupLimitReached
  | DraftAccessDenied
  | AccessUnavailable
  | RequestThrottled
  | SellersUnavailable
  | FileNotFound
  | DraftConflict;

export interface MyFileConfirmRegisterNameDependencies
  extends RegisterLookupDependencies, RegisterNameDependencies {
  readonly revisions: BusinessFileRevisionRepository;
  readonly outbox: OutboxWriter;
  readonly policy: SellerMarketPolicy;
  readonly identifierSchemes: BusinessIdentifierSchemes;
}

type Confirmed = Result<RegisterNameConfirmed, MyFileConfirmRegisterNameFailure>;

/**
 * `my-file.confirm-register-name` (ADR-0071 decision 3.4; seller sign-up PR 2.2): the Seller Owner
 * says that the registered business shown for the saved number is theirs. Rule `permissions
 * [sellers.business-identity.edit]` (protected: only the Owner holds it, and an account signs in only
 * with a confirmed email), never in an acting-as session. In order:
 *
 * 1. the saves limit; then every refusal that needs no call: a Market that shows no name, no file,
 *    another version than the page shows, a frozen draft, no number, a number the register refused;
 * 2. the lookup quotas of a save (a name that was shown is not stored, so the register is asked again);
 * 3. outside any unit, the register's answer. Its name counts as confirmed only when the stored
 *    answer is of this number and this file version and its keyed hash is of the same name. Otherwise
 *    the new name is shown and its hash kept: the page asks again;
 * 4. one read-write unit writes the sealed name over the version read, withdraws a pending submission
 *    as every edit does, and stores the answer for the new version, so the submission need not ask.
 *
 * The confirmation does not prove control of the business: the reviewer reads "filled from the
 * register". The name reaches no log, event, audit row or mail.
 */
export class MyFileConfirmRegisterName extends UseCase<
  MyFileConfirmRegisterNameInput,
  RegisterNameConfirmed,
  MyFileConfirmRegisterNameFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.my-file-confirm-register-name',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  readonly #logger = new Logger('MyFileConfirmRegisterName');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MyFileConfirmRegisterNameDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MyFileConfirmRegisterNameInput,
  ): Promise<Confirmed> {
    const result = await this.confirm(context, input ?? {});
    logDraftOutcome(
      'my-file-confirm-register-name',
      context,
      sellerActorOf(context)?.sellerId ?? null,
      result.ok ? result.value.result : result.error.code,
    );
    return result;
  }

  private async confirm(
    context: CallContext,
    input: MyFileConfirmRegisterNameInput,
  ): Promise<Confirmed> {
    const owner = sellerActorOf(context);
    if (owner === null || isActingAs(context.actor)) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, files, policy, identifierSchemes, registerChecks, cipher, clock } =
      this.deps;

    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const scheme = identifierSchemes.schemeOf(market);
    const requirements = draftRequirementsOf(policy, market);
    if (scheme === null || requirements === null) return err({ code: 'sellers.unavailable' });

    let plan: LookupPlan;
    let loaded;
    try {
      const configured = lookupPlanOf(this.deps, market);
      if (!showsRegisterName(context, configured)) return err({ code: 'register-name.not-shown' });
      plan = configured;
      loaded = await unitOfWork.run(
        market,
        async () => {
          const file = await files.findById(market, owner.sellerId);
          const index = file?.state.draft.identifier?.index ?? null;
          const existing =
            index === null ? null : await registerChecks.find(market, owner.sellerId, index);
          return ok({ file, existing });
        },
        { readOnly: true },
      );
    } catch (error) {
      return this.unavailable(context, 'read-failed', error);
    }
    if (!loaded.ok || loaded.value.file === null) return err({ code: 'file.not-found' });
    const { file: current, existing } = loaded.value;
    // A page that names no version cannot confirm what it shows.
    if (input.expectedVersion === undefined || isStaleSave(current, input.expectedVersion)) {
      return err({ code: 'conflict.stale' });
    }
    const frozen = current.frozen();
    if (frozen !== null) return err(frozen);
    const saved = current.state.draft.identifier;
    if (saved === null || saved.scheme !== scheme.scheme) {
      return err({ code: 'file.incomplete', missing: ['identifier'] });
    }
    const unchanged = (result: RegisterNameResult, registerName: RegisterName | null = null) =>
      ok({ ...draftSaved(current, requirements), result, registerName });
    // A definite negative is sticky, as in every save (design 3.4): a yes never asks it away.
    if (existing !== null && existing.definiteNegativeAt !== null) return unchanged('not-matched');
    let snapshotAt = clock.now();
    if (Temporal.Instant.compare(snapshotAt, current.state.lastChangedAt) < 0) {
      snapshotAt = current.state.lastChangedAt;
    }

    const quota = await reserveLookupQuota(
      this.deps,
      context,
      { accountId: owner.accountId, origin: input.origin ?? null },
      plan.settings,
    );
    if (!quota.ok) return quota;
    if (quota.value === 'budget-exhausted') return unchanged('could-not-be-checked');

    let identifier: NormalisedIdentifier;
    try {
      const opened = await cipher.open(market, owner.sellerId, 'identifier', saved.sealed);
      if (!opened.ok) return err({ code: 'sellers.unavailable' });
      const value = parseBusinessIdentifier(opened.value, scheme);
      if (!value.ok) return err({ code: 'file.incomplete', missing: ['identifier'] });
      identifier = value.value.value;
    } catch (error) {
      return this.unavailable(context, 'open-failed', error);
    }

    const run: LookupRun = {
      sellerId: owner.sellerId,
      scheme: scheme.scheme,
      identifier,
      index: saved.index,
      file: current,
      snapshotAt,
      by: { kind: 'seller', accountId: owner.accountId },
    };
    const answer = await askAndCompare(this.deps, context, plan, run);
    if (answer.outcome === 'unavailable') {
      if (replacesOnRelookup(existing, answer.outcome)) {
        await this.store(context, run, answer);
      } else {
        await this.logOnly(context, run, answer);
      }
      return unchanged('could-not-be-checked');
    }
    if (answer.outcome !== 'active') {
      await this.store(context, run, answer);
      return unchanged('not-matched');
    }
    const offer = await registerNameOffer(this.deps, context, owner.sellerId, answer);
    if (offer === null) {
      await this.store(context, run, answer);
      return unchanged('no-name');
    }
    const isTheShownOne =
      existing?.outcome === 'active' &&
      existing.comparedFileVersion === current.state.version &&
      sameNameHash(existing.shownNameHash, offer.hash);
    if (!isTheShownOne) {
      const check = await this.store(context, run, answer, offer.hash);
      // Without the stored hash the name could never be confirmed.
      return check === null ? unchanged('could-not-be-checked') : unchanged('shown', offer.shown);
    }
    return this.write(context, run, answer, offer.shown, requirements);
  }

  /** Keeps the answer, unless a reviewer or another save stored a newer one meanwhile. */
  private store(
    context: CallContext,
    run: LookupRun,
    answer: ComparedAnswer,
    shownNameHash: Uint8Array | null = null,
  ): Promise<RegisterCheck | null> {
    return recordResult(this.deps, context, run, answer, shownNameHash, true);
  }

  private async write(
    context: CallContext,
    run: LookupRun,
    answer: ComparedAnswer,
    shown: RegisterName,
    requirements: Parameters<SellerFile['confirmRegisterName']>[2],
  ): Promise<Confirmed> {
    const { market } = context;
    const { unitOfWork, files, cipher, clock } = this.deps;
    const { sellerId } = run;
    let sealed;
    try {
      sealed = await cipher.seal(market, sellerId, 'business-name', shown.name);
    } catch (error) {
      return this.unavailable(context, 'seal-failed', error);
    }
    if (!sealed.ok) return err({ code: 'sellers.unavailable' });
    const name = sealed.value;
    return unitOfWork.run<RegisterNameConfirmed, MyFileConfirmRegisterNameFailure>(
      market,
      async () => {
        const file = await files.findById(market, sellerId);
        if (file === null) return err({ code: 'file.not-found' });
        // The version holds the number too: every change of it raises the version.
        if (file.state.version !== run.file.state.version) return err({ code: 'conflict.stale' });
        const now = clock.now();
        const applied = file.confirmRegisterName(name, now, requirements);
        if (!applied.ok) return applied;
        if (!(await files.saveDraft(market, file))) return err({ code: 'conflict.stale' });
        // The save holds the file's row. A reviewer's answer that came while the register was asked,
        // for example that the number is cancelled, is never replaced by this older one.
        if (await storedAnswerStays(this.deps, market, run)) return err({ code: 'conflict.stale' });
        const edit = await withdrawPendingOnEdit(this.deps, context, file);
        if (edit === 'lost') return err({ code: 'conflict.stale' });
        // The comparison read this very draft but for the name, which now is the register's own.
        const mismatches = answer.mismatches.filter((flag) => flag !== 'business-name');
        await writeResult(
          this.deps,
          market,
          { ...run, file, snapshotAt: now },
          { ...answer, mismatches },
          now,
        );
        return ok({
          ...draftSaved(file, requirements, edit === 'withdrawn'),
          result: 'confirmed',
          registerName: shown,
        });
      },
    );
  }

  /** The try is kept in the log; an earlier answer of the register stays in force. */
  private async logOnly(
    context: CallContext,
    run: LookupRun,
    answer: ComparedAnswer,
  ): Promise<void> {
    const { market } = context;
    try {
      await this.deps.unitOfWork.run(market, async () =>
        ok(await logAnswer(this.deps, market, run, answer, this.deps.clock.now())),
      );
    } catch (error) {
      this.logFailure(context, 'not-logged', error);
    }
  }

  private unavailable(
    context: CallContext,
    step: string,
    error: unknown,
  ): Result<never, SellersUnavailable> {
    this.logFailure(context, step, error);
    return err({ code: 'sellers.unavailable' });
  }

  private logFailure(context: CallContext, step: string, error: unknown): void {
    // The error's class only: its message may quote a value.
    this.#logger.error({
      msg: `sellers.my-file-confirm-register-name.${step}`,
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
