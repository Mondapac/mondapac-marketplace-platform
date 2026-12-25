import { Temporal, err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_IDENTITY_EDIT } from '../../contracts/permissions';
import { SAVE_LIMITS } from '../../domain/rate-limits';
import type { TaxAnswerRefused } from '../../domain/tax-answer';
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
  type DraftConflict,
  type DraftSaved,
  type DraftValidationFailed,
  type FileNotFound,
} from '../draft/draft-view';
import { withdrawPendingOnEdit } from '../draft/withdraw-on-edit';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RateCounterKeys } from '../ports/rate-counter-keys';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';

/** The answer as the seller sends it. The request has no seller id, Market or zone. */
export interface MyFileSaveTaxRegistrationInput {
  readonly registered: boolean;
  /** `YYYY-MM-DD`, the local date the registration started; null for a no. */
  readonly effectiveFrom: string | null;
  /** The version of the file the seller's page shows: another one is `conflict.stale`. */
  readonly expectedVersion: number;
}

export type MyFileSaveTaxRegistrationFailure =
  | DraftValidationFailed
  | { readonly code: 'file.change-request-required' }
  | { readonly code: 'file.decision-in-progress' }
  | DraftAccessDenied
  | AccessUnavailable
  | RequestThrottled
  | SellersUnavailable
  | FileNotFound
  | DraftConflict;

export interface MyFileSaveTaxRegistrationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly outbox: OutboxWriter;
  readonly policy: SellerMarketPolicy;
  readonly counters: RateCounterRepository;
  readonly counterKeys: RateCounterKeys;
  readonly clock: Clock;
}

/** The field code of each refusal of the date (paths and codes only, design 8.3). */
const DATE_CODES: Readonly<Record<TaxAnswerRefused['code'], string>> = {
  'tax.effective-from-required': 'required',
  'tax.effective-from-unexpected': 'unexpected',
  'tax.effective-from-range': 'range',
  'tax.effective-from-future': 'future',
};

const dateProblem = (code: string): DraftValidationFailed => ({
  code: 'validation.failed',
  fields: [{ path: 'effectiveFrom', code }],
});

/**
 * `my-file.save-tax-registration` (ADR-0071 decision 4; seller sign-up PR 0.3): the Seller Owner
 * says whether the business is registered for the Market's indirect tax, and since when. Rule
 * `permissions [sellers.business-identity.edit]`, allowed while the seller is not approved; the
 * owner is `ActorContext.sellerId`. In order:
 *
 * 1. the saves limit of 6.5 is reserved before any work;
 * 2. the date is read as a calendar date;
 * 3. one read-write unit loads the file, refuses a version other than the one the page showed
 *    (`conflict.stale`), saves the answer in the aggregate (a yes needs a date that is not in the
 *    future in the seller's own zone, or the Market's while no address is saved), writes it over
 *    the version read and withdraws a pending submission (design 3.1). The answer the draft
 *    already holds is a no-op.
 *
 * It writes no tax period and touches no setting of discounts or invoices: the period is written
 * by the approval ({@link settleDecision}).
 */
export class MyFileSaveTaxRegistration extends UseCase<
  MyFileSaveTaxRegistrationInput,
  DraftSaved,
  MyFileSaveTaxRegistrationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.my-file-save-tax-registration',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_IDENTITY_EDIT.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MyFileSaveTaxRegistrationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: MyFileSaveTaxRegistrationInput,
  ): Promise<Result<DraftSaved, MyFileSaveTaxRegistrationFailure>> {
    const result = await this.save(context, input);
    logDraftOutcome(
      'my-file-save-tax-registration',
      context,
      sellerActorOf(context)?.sellerId ?? null,
      result.ok ? 'saved' : result.error.code,
    );
    return result;
  }

  private async save(
    context: CallContext,
    input: MyFileSaveTaxRegistrationInput,
  ): Promise<Result<DraftSaved, MyFileSaveTaxRegistrationFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    const { market } = context;
    const { unitOfWork, files, policy, clock } = this.deps;

    const reserved = await reserveRateLimits(this.deps, context, SAVE_LIMITS, owner.accountId);
    if (!reserved.ok) return reserved;

    const requirements = draftRequirementsOf(policy, market);
    if (requirements === null) return err({ code: 'sellers.unavailable' });

    let effectiveFrom: Temporal.PlainDate | null = null;
    if (input.effectiveFrom !== null) {
      try {
        effectiveFrom = Temporal.PlainDate.from(input.effectiveFrom, { overflow: 'reject' });
      } catch {
        return err(dateProblem('format'));
      }
    }
    const answer = { registered: input.registered, effectiveFrom };
    const marketZone = policy.timezone(market);

    return unitOfWork.run<DraftSaved, MyFileSaveTaxRegistrationFailure>(market, async () => {
      const file = await files.findById(market, owner.sellerId);
      if (file === null) return err({ code: 'file.not-found' });
      const frozen = file.frozen();
      if (frozen !== null) return err(frozen);
      if (file.state.version !== input.expectedVersion) return err({ code: 'conflict.stale' });
      const saved = file.saveTaxRegistration(answer, marketZone, clock.now(), requirements);
      if (!saved.ok) {
        const { code } = saved.error;
        return code === 'file.change-request-required' || code === 'file.decision-in-progress'
          ? err({ code })
          : err(dateProblem(DATE_CODES[code]));
      }
      if (file.state.version === file.persistedVersion) return ok(draftSaved(file, requirements));
      if (!(await files.saveDraft(market, file))) return err({ code: 'conflict.stale' });
      const edit = await withdrawPendingOnEdit(this.deps, context, file);
      if (edit === 'lost') return err({ code: 'conflict.stale' });
      return ok(draftSaved(file, requirements, edit === 'withdrawn'));
    });
  }
}
