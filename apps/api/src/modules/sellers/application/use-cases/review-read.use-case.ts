import { Logger } from '@nestjs/common';
import { claimWordsIn } from '../../domain/store-name';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  MarketContext,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { SELLERS_BUSINESS_DETAILS_VIEW } from '../../contracts/permissions';
import { BusinessDetailsViewed } from '../../domain/audit';
import type {
  BusinessFileContent,
  BusinessFileRevision,
  RegisterSnapshotOutcome,
} from '../../domain/business-file-revision';
import {
  registerStateOf,
  registerStateWithoutLookup,
  staleReasonOf,
  type RegisterCheck,
  type RegisterMismatch,
  type RegisterStaleReason,
  type RegisterState,
} from '../../domain/register-check';
import {
  registerGuard,
  registerStandingOfPending,
  type ManualRegisterCheck,
} from '../../domain/review-check';
import type { RevisionKind } from '../../domain/revision-kinds';
import type { RevisionStatus } from '../../domain/business-file-revision';
import type { AccessState } from '../../domain/seller-status';
import type { SealedRevisionContent } from '../../domain/sealed';
import type { SubmittedTaxAnswer } from '../../domain/tax-answer';
import type {
  AccessUnavailable,
  DraftAccessDenied,
  SellersUnavailable,
} from '../draft/draft-support';
import type { FileNotFound } from '../draft/draft-view';
import type { SellerAcceptanceRecords } from '../ports/seller-documents';
import { isAnswerLate } from '../../domain/review-due-time';
import type { BusinessIdentifierSchemes } from '../ports/business-identifier-scheme';
import type { OnboardingAreas } from '../ports/seller-market-formats';
import type { ServiceAreas } from '../ports/seller-market-formats';
import type { AreaNameSource } from '../ports/service-area-names.repository';
import type { ChangesRequest } from '../../domain/changes-request';
import { openChangesRequest, type ChangesRequestedView } from '../review/changes-requested-view';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { ChangeNoteCipher } from '../ports/change-note-cipher';
import type { ChangesRequestRepository } from '../ports/changes-request.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { RegisterLookupPolicy } from '../ports/register-lookup-policy';
import type { TaxRegistrationStore } from '../ports/tax-registration.store';
import { firstPeriodIdOf, taxHoldOf } from '../tax-registration/tax-standing';
import type { ReviewCheckRepository } from '../ports/review-check.repository';
import type { RevisionContentSealer } from '../ports/revision-content-sealer';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import { identityReadFailure } from '../ports/seller-account-directory';
import type { SellerFileRepository } from '../ports/seller-file.repository';

/** The seller whose file is reviewed: from the path of the admin route. */
export interface ReviewReadInput {
  readonly sellerId?: unknown;
  /**
   * An explicit request to see the details in clear (seller page v2, phase 4). Without it the
   * details of a seller whose application is no longer pending are masked on the server.
   */
  readonly reveal?: unknown;
}

/**
 * One revision as the reviewer sees it, **in clear**: personal data end to end. The HTTP slice
 * answers it with `Cache-Control: no-store` (design 8.3); it never reaches a log, an event or an
 * audit row.
 */
export interface ReviewRevisionView {
  readonly id: string;
  readonly kind: RevisionKind;
  readonly revisionNo: number;
  readonly status: RevisionStatus;
  readonly createdAt: Temporal.Instant;
  /** By when the seller was promised an answer; null when none was, or nothing waits for one. */
  readonly reviewDueAt: Temporal.Instant | null;
  /** Whether the promised day is over in the zone of the store (`isAnswerLate`). */
  readonly answerLate: boolean;
  /**
   * The area the revision's postcode falls in now (ADR-0060 decision 7: sellers follow their
   * postcode), else the code stored at submission (no postcode, none falls in an area, or the
   * areas cannot be read).
   */
  readonly serviceAreaCode: string;
  /** The English display name of the area (edited, else configured); null for an unknown code. */
  readonly serviceAreaName: string | null;
  /**
   * True when the revision's postcode now falls in no area (its area archived, or the postcode
   * dropped since the submission): an approval is refused `address.outside-service-area`.
   */
  readonly serviceAreaOutside: boolean;
  /**
   * True when the area takes no new sellers now (switched off since the submission). It warns and
   * holds nothing: the seller applied while it was open. False when the areas cannot be read.
   */
  readonly serviceAreaClosed: boolean;
  readonly operatingTimezone: string;
  /**
   * The seller's answer to the indirect-tax question, shown beside the register result (ADR-0071
   * decision 4); null for a submission older than the question.
   */
  readonly taxRegistration: SubmittedTaxAnswer | null;
  /** The register answer the submission recorded (design 3.4), never a register value. */
  readonly registerAtSubmission: {
    readonly outcome: RegisterSnapshotOutcome;
    readonly mismatches: readonly RegisterMismatch[];
    readonly checkedAt: Temporal.Instant | null;
  };
  /**
   * The Market's claim words found in the store name (design 3.5, Hassan M1): a reviewer hint,
   * never a refusal. A claim is allowed only through a certificate, so the reviewer looks.
   */
  readonly storeNameClaimWords: readonly string[];
  /**
   * The business name was filled in from the register and confirmed by the Owner (ADR-0071 decision
   * 3.7): "filled from the register", never "matches", and no proof of control.
   */
  readonly businessNameFromRegister: boolean;
  readonly content: {
    readonly storeName: string;
    /** Empty once the register withdrew the name and an admin deleted it. */
    readonly businessName: string;
    readonly phone: string;
    readonly contactEmail: string | null;
    readonly address: Readonly<Record<string, string>>;
    readonly registeredAddress: Readonly<Record<string, string>> | null;
    readonly identifier: {
      readonly scheme: string;
      readonly value: string;
      readonly display: string;
    } | null;
    readonly registeredForIndirectTax: boolean | null;
  };
}

/** One recorded acceptance: which version, and when. */
export interface ReviewAcceptance {
  readonly versionNo: number;
  readonly acceptedAt: Temporal.Instant;
}

/**
 * What the seller agreed to with the submission (VER-11). `none`: older than the question.
 * `hidden`: this reviewer lacks `legal.seller-acceptance.view`. `unavailable`: the record cannot be
 * read now. `missing`: the submission names a record that does not exist, which is a fault and
 * never reads as `none`.
 */
export type ReviewAgreementView =
  | { readonly state: 'none' | 'hidden' | 'unavailable' | 'missing' }
  | {
      readonly state: 'recorded';
      readonly sellerTerms: ReviewAcceptance;
      readonly licenceStatement: ReviewAcceptance;
      /** The version of "These details are true." the seller ticked. */
      readonly detailsStatementVersionNo: number;
    };

/** Where the revision's identifier stands against the register now (design 3.4, 7.7). */
export interface ReviewRegisterView {
  readonly lookup: 'configured' | 'none';
  readonly state: RegisterState;
  readonly mismatches: readonly RegisterMismatch[];
  readonly staleReason: RegisterStaleReason | null;
  readonly checkedAt: Temporal.Instant | null;
  /**
   * Whether the register guard of the approval refuses now (design 3.4; AC 31, 32): the very guard
   * `review.approve` runs, so the page and the decision never disagree.
   */
  readonly blocksApproval: boolean;
  /**
   * Whether the register's other answer about the tax registration holds the approval (ADR-0073
   * decision 3.3): the very rule `review.approve` runs.
   */
  readonly taxHold: boolean;
  /** What the reviewer read in the register by hand for the pending revision, or null. */
  readonly manualCheck: {
    readonly observedOutcome: ManualRegisterCheck['observed'];
    readonly recordedAt: Temporal.Instant;
  } | null;
}

export interface ReviewView {
  readonly sellerId: string;
  /** `identity`'s state, read live. */
  readonly access: AccessState;
  /**
   * The business details are masked (phone, email, address, business name and number show a
   * few characters only) and no audit row was written. A reveal request answers `false`.
   */
  readonly masked: boolean;
  /** The revision under review: the pending one, else the latest. */
  readonly current: ReviewRevisionView;
  /** The approved revision shown beside a pending identity change; null otherwise. */
  readonly previous: ReviewRevisionView | null;
  readonly register: ReviewRegisterView;
  /** What the seller agreed to with `current`. */
  readonly agreement: ReviewAgreementView;
  /**
   * A decision on the pending revision is in flight (design 7.3): approve, reject and the manual
   * check are refused until it settles, within minutes.
   */
  readonly decisionInProgress: boolean;
  /**
   * The open changes request: what a reviewer asked for on an earlier submission, beside the new one.
   * In a masked answer the texts are null. Null when there is none.
   */
  readonly changesRequested: ChangesRequestedView | null;
}

export type ReviewReadFailure =
  | FileNotFound
  | DraftAccessDenied
  | AccessUnavailable
  | SellersUnavailable
  | { readonly code: 'review.no-revision' };

/** The area a postcode falls in now: undefined when the areas cannot be read. */
type AreaNow = (
  postcode: string,
) => { readonly code: string; readonly sellerOnboardingEnabled: boolean } | null | undefined;

export interface ReviewReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly sealer: RevisionContentSealer;
  readonly changesRequests: ChangesRequestRepository;
  readonly noteCipher: ChangeNoteCipher;
  readonly registerChecks: RegisterCheckRepository;
  readonly registerPolicy: RegisterLookupPolicy;
  readonly taxRecords: TaxRegistrationStore;
  readonly reviewChecks: ReviewCheckRepository;
  readonly acceptances: SellerAcceptanceRecords;
  readonly accessReader: SellerAccessReader;
  readonly identifierSchemes: BusinessIdentifierSchemes;
  readonly onboardingAreas: OnboardingAreas;
  readonly areas: ServiceAreas;
  readonly policy: Pick<SellerMarketPolicy, 'reservedWords'>;
  readonly areaNames: AreaNameSource;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

interface Loaded {
  readonly current: BusinessFileRevision;
  readonly previous: BusinessFileRevision | null;
  readonly currentSealed: SealedRevisionContent;
  readonly previousSealed: SealedRevisionContent | null;
  readonly check: RegisterCheck | null;
  readonly manual: ManualRegisterCheck | null;
  readonly taxHold: boolean;
  readonly fileChangedAt: Temporal.Instant;
  readonly fileVersion: number;
  readonly decisionInProgress: boolean;
  readonly request: ChangesRequest | null;
}

/**
 * `review.read` (sellers design 6.2, 8.3, 9; slice 7a-read): the review page of one seller. Rule
 * `permissions [sellers.business-details.view]`; the default role mapping puts that key beside
 * `identity.seller-access.approve` (design 6.2, Hassan M4). The seller id comes from the path
 * and is read with the request's Market, so a seller of another Market, an unknown id and a
 * malformed id are all `file.not-found`, byte-identical (AC 1).
 *
 * What it returns: the revision under review (the pending one, else the latest) and, beside a
 * pending identity change, the approved one; no history beyond these two (design 6.2). The sealed
 * content is read in a read-only unit, opened outside any unit (PP 3.1 row 5), checked against
 * the revision's keyed hash, and only then does a read-write unit write the
 * `sellers.business-details.viewed` audit row: when that row is refused nothing is returned.
 * Clear content is never logged; the log line holds the outcome code, the Market and the
 * correlation id.
 */
export class ReviewRead extends UseCase<ReviewReadInput, ReviewView, ReviewReadFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.review-read',
    rule: { kind: 'permissions', allOf: [SELLERS_BUSINESS_DETAILS_VIEW.key] },
  };

  readonly #logger = new Logger('ReviewRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ReviewReadInput,
  ): Promise<Result<ReviewView, ReviewReadFailure>> {
    const result = await this.read(context, input ?? {});
    this.#logger.log({
      msg: 'sellers.review-read',
      code: result.ok ? 'read' : result.error.code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async read(
    context: CallContext,
    input: ReviewReadInput,
  ): Promise<Result<ReviewView, ReviewReadFailure>> {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'file.not-found' });
    const sellerId = parsed.value;
    const { market } = context;
    const { unitOfWork, accessReader } = this.deps;

    let access: AccessState | null;
    try {
      access = await accessReader.accessOf(context, sellerId);
    } catch (error) {
      return err(identityReadFailure(error));
    }
    if (access === null) return err({ code: 'file.not-found' });

    try {
      const loaded = await unitOfWork.run(market, () => this.load(market, sellerId), {
        readOnly: true,
      });
      if (!loaded.ok) return err({ code: 'access.unavailable' });
      if (loaded.value === 'no-file') return err({ code: 'file.not-found' });
      if (loaded.value === 'no-revision') return err({ code: 'review.no-revision' });
      const data = loaded.value;

      const edited = await this.deps.areaNames.edited(market);
      const configuredNames = await this.deps.onboardingAreas.namesOf(market);
      const areaNameOf = (code: string): string | null =>
        edited.get(code)?.['en'] ?? configuredNames.get(code) ?? null;
      // The areas as they stand now; unreadable areas place no postcode (the stored code shows).
      const lookup = await this.deps.areas.lookup(market).catch(() => null);
      const areaNow: AreaNow = (postcode) => (lookup === null ? undefined : lookup(postcode));
      const current = await this.open(
        market,
        sellerId,
        data.current,
        data.currentSealed,
        areaNameOf,
        areaNow,
      );
      const previous =
        data.previous === null || data.previousSealed === null
          ? null
          : await this.open(
              market,
              sellerId,
              data.previous,
              data.previousSealed,
              areaNameOf,
              areaNow,
            );
      if (current === null || (data.previous !== null && previous === null)) {
        return err({ code: 'sellers.unavailable' });
      }

      const agreement = await this.agreementOf(context, sellerId, data.current);

      // Pending applications stay in clear for the reviewer; any other state is masked until an
      // explicit reveal (seller page v2, phase 4). A masked answer opens nothing the admin sees in
      // clear, so only a clear read writes the audit row.
      const masked = access !== 'pending' && input.reveal !== true;
      if (masked) {
        return ok({
          sellerId,
          access,
          masked: true,
          current: maskRevision(current),
          previous: previous === null ? null : maskRevision(previous),
          register: this.registerOf(market, data),
          agreement,
          decisionInProgress: data.decisionInProgress,
          changesRequested:
            data.request === null
              ? null
              : {
                  requestedAt: data.request.requestedAt,
                  changes: data.request.marks.map(({ part, reason }) => ({
                    part,
                    reason,
                    note: null,
                  })),
                },
        });
      }

      const changesRequested =
        data.request === null
          ? null
          : await openChangesRequest(this.deps.noteCipher, market, sellerId, data.request);
      if (data.request !== null && changesRequested === null) {
        return err({ code: 'sellers.unavailable' });
      }

      // The audit row, in the unit of the read: refused, nothing is returned (design 9).
      const written = await unitOfWork.run(market, async () => {
        await this.deps.audit.record(
          context,
          BusinessDetailsViewed.entry(sellerId, {
            after: {
              readKind: 'review',
              revisionId: data.current.id,
              previousRevisionId: data.previous?.id ?? null,
            },
          }),
        );
        return ok(undefined);
      });
      if (!written.ok) return err({ code: 'access.unavailable' });

      return ok({
        sellerId,
        access,
        masked: false,
        current,
        previous,
        register: this.registerOf(market, data),
        agreement,
        decisionInProgress: data.decisionInProgress,
        changesRequested,
      });
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }

  private async load(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<Result<Loaded | 'no-file' | 'no-revision', never>> {
    const { files, revisions, registerChecks, reviewChecks } = this.deps;
    const file = await files.findById(market, sellerId);
    if (file === null) return ok('no-file');
    const pending = await revisions.findPending(market, sellerId);
    const current = pending ?? (await revisions.findLatest(market, sellerId));
    if (current === null) return ok('no-revision');
    const approved = await revisions.findApproved(market, sellerId);
    const previous = approved !== null && approved.id !== current.id ? approved : null;
    const currentSealed = await revisions.readSealedContent(market, sellerId, current.id);
    const previousSealed =
      previous === null ? null : await revisions.readSealedContent(market, sellerId, previous.id);
    if (currentSealed === null || (previous !== null && previousSealed === null)) {
      throw new Error('review-read: a revision without its sealed content');
    }
    const open = file.state.changesRevisionId;
    const request =
      open === null ? null : await this.deps.changesRequests.find(market, sellerId, open);
    // Read also while the Market asks no register, as the decision does.
    const check =
      current.identifierIndex === null
        ? null
        : await registerChecks.find(market, sellerId, current.identifierIndex);
    const manual =
      current.status === 'pending'
        ? await reviewChecks.findManualRegisterCheck(market, sellerId, current.id)
        : null;
    return ok({
      current,
      previous,
      currentSealed,
      previousSealed,
      check,
      manual,
      taxHold:
        current.status === 'pending' &&
        taxHoldOf(
          current,
          await this.deps.taxRecords.standing(market, sellerId, firstPeriodIdOf(current)),
          check,
        ),
      fileChangedAt: file.state.lastChangedAt,
      fileVersion: file.state.version,
      decisionInProgress: file.state.decisionIntent !== null,
      request,
    });
  }

  /**
   * The acceptances the revision names, read from `legal` outside any unit under the caller's own
   * keys. It informs the reviewer, so no answer of `legal` keeps the page from opening.
   */
  private async agreementOf(
    context: CallContext,
    sellerId: Id<'Seller'>,
    { id, agreement }: BusinessFileRevision,
  ): Promise<ReviewAgreementView> {
    if (agreement === null) return { state: 'none' };
    const fault = (reason: 'missing' | 'unavailable'): ReviewAgreementView => {
      this.#logger.error({
        msg: 'sellers.review-read.agreement',
        reason,
        revisionId: id,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return { state: reason };
    };
    let read;
    try {
      read = await this.deps.acceptances.sellerAcceptanceOf(context, {
        sellerId,
        ids: [agreement.sellerTermsAcceptanceId, agreement.licenceStatementAcceptanceId],
      });
    } catch {
      return fault('unavailable');
    }
    if (!read.ok) {
      return read.error.code === 'access.unavailable' ? fault('unavailable') : { state: 'hidden' };
    }
    const { sellerTerms, licenceStatement } = read.value;
    if (sellerTerms === null || licenceStatement === null) return fault('missing');
    const shown = ({ versionNo, acceptedAt }: ReviewAcceptance) => ({ versionNo, acceptedAt });
    return {
      state: 'recorded',
      sellerTerms: shown(sellerTerms),
      licenceStatement: shown(licenceStatement),
      detailsStatementVersionNo: agreement.detailsStatementVersionNo,
    };
  }

  /** Opens a revision's content and checks it against the keyed hash the revision recorded. */
  private async open(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revision: BusinessFileRevision,
    sealed: SealedRevisionContent,
    areaNameOf: (code: string) => string | null,
    areaNow: AreaNow,
  ): Promise<ReviewRevisionView | null> {
    const { sealer, identifierSchemes } = this.deps;
    // A fixed, personal-data-free reason: a hash mismatch may mean the stored content was tampered
    // with, so it must be visible in the log (Hassan, low).
    const refuse = (reason: 'open-failed' | 'content-hash-mismatch'): null => {
      this.#logger.warn({
        msg: 'sellers.review-read-refused',
        reason,
        revisionId: revision.id,
        marketId: market.marketId,
      });
      return null;
    };
    const opened = await sealer.open(market, sellerId, sealed);
    if (!opened.ok) return refuse('open-failed');
    const hashed = await sealer.hash(market, sellerId, opened.value);
    if (!hashed.ok || hashed.value !== revision.contentHash) return refuse('content-hash-mismatch');
    const scheme = identifierSchemes.schemeOf(market);
    // undefined: not known (no postcode, or areas unreadable); null: the postcode is in no area.
    const placed =
      revision.operatingPostcode === null ? undefined : areaNow(revision.operatingPostcode);
    const dueAt = revision.status === 'pending' ? revision.reviewDueAt : null;
    return {
      id: revision.id,
      kind: revision.kind,
      revisionNo: revision.revisionNo,
      status: revision.status,
      createdAt: revision.createdAt,
      reviewDueAt: dueAt,
      answerLate:
        dueAt !== null && isAnswerLate(dueAt, revision.operatingTimezone, this.deps.clock.now()),
      serviceAreaCode: placed?.code ?? revision.serviceAreaCode,
      serviceAreaName: areaNameOf(placed?.code ?? revision.serviceAreaCode),
      serviceAreaOutside: placed === null,
      serviceAreaClosed: placed?.sellerOnboardingEnabled === false,
      operatingTimezone: revision.operatingTimezone,
      taxRegistration: revision.taxRegistration,
      registerAtSubmission: {
        outcome: revision.register.outcome,
        mismatches: revision.register.mismatches,
        checkedAt: revision.register.checkedAt,
      },
      storeNameClaimWords: this.#claimWordsIn(market, opened.value.storeName),
      businessNameFromRegister: revision.businessNameFromRegister,
      content: contentView(opened.value, scheme),
    };
  }

  /** The claim words in a store name; none for a Market without a configured list. */
  #claimWordsIn(market: MarketContext, storeName: string): readonly string[] {
    const reserved = this.deps.policy.reservedWords(market);
    return reserved === null ? [] : claimWordsIn(storeName, reserved);
  }

  private registerOf(market: MarketContext, data: Loaded): ReviewRegisterView {
    const settings = this.deps.registerPolicy.settingsOf(market);
    const now = this.deps.clock.now();
    const blocked = !registerGuard({
      hasIdentifier: data.current.identifierIndex !== null,
      lookupMaxResultAgeDays: settings.kind === 'configured' ? settings.maxResultAgeDays : null,
      snapshot: data.current.register,
      submittedAt: data.current.createdAt,
      check: data.check,
      manual: data.manual,
      now,
    }).ok;
    const manualCheck =
      data.manual === null
        ? null
        : { observedOutcome: data.manual.observed, recordedAt: data.manual.recordedAt };
    if (settings.kind !== 'configured') {
      const remembered = registerStateWithoutLookup(data.check);
      return {
        lookup: 'none',
        state: remembered,
        mismatches: [],
        staleReason: null,
        checkedAt: remembered === 'negative' ? (data.check?.checkedAt ?? null) : null,
        blocksApproval: blocked,
        taxHold: data.taxHold,
        manualCheck,
      };
    }
    const { check, current, fileChangedAt, fileVersion } = data;
    const maxAge = settings.maxResultAgeDays;
    const { state, staleReason } =
      current.status === 'pending'
        ? registerStandingOfPending(
            check,
            { snapshot: current.register, submittedAt: current.createdAt },
            now,
            maxAge,
          )
        : {
            state: registerStateOf(check, now, maxAge, fileChangedAt, fileVersion),
            staleReason: staleReasonOf(check, now, maxAge, fileChangedAt, fileVersion),
          };
    return {
      lookup: 'configured',
      state,
      mismatches: state === 'active' && check !== null ? check.mismatches : [],
      staleReason,
      checkedAt: state === 'not-performed' || check === null ? null : check.checkedAt,
      blocksApproval: blocked,
      taxHold: data.taxHold,
      manualCheck,
    };
  }
}

function contentView(
  content: BusinessFileContent,
  scheme: ReturnType<BusinessIdentifierSchemes['schemeOf']>,
): ReviewRevisionView['content'] {
  return {
    storeName: content.storeName,
    businessName: content.businessName,
    phone: content.phone,
    contactEmail: content.contactEmail,
    address: content.address,
    registeredAddress: content.registeredAddress,
    identifier:
      content.identifier === null
        ? null
        : {
            scheme: content.identifier.scheme,
            value: content.identifier.value,
            display:
              scheme?.scheme === content.identifier.scheme
                ? scheme.display(content.identifier.value)
                : content.identifier.value,
          },
    registeredForIndirectTax: content.registeredForIndirectTax,
  };
}

const DOTS = '••••';
const tail = (value: string, keep: number): string => {
  const kept = value.replace(/\s+/g, '').slice(-keep);
  return `${DOTS}${value.replace(/\s+/g, '').length > keep ? kept : ''}`;
};

/**
 * The details of a revision with every personal value cut down to a few characters (server-side:
 * the clear value never leaves the API in a masked answer). The store name is public and stays.
 */
export function maskRevision(revision: ReviewRevisionView): ReviewRevisionView {
  const { content } = revision;
  const maskAddress = (address: Readonly<Record<string, string>>) =>
    Object.fromEntries(Object.keys(address).map((key) => [key, DOTS]));
  const email = content.contactEmail;
  const at = email === null ? -1 : email.indexOf('@');
  // An allow-list: only the fields named here leave a masked answer, so a field added to the
  // view later is hidden until someone decides to show it.
  return {
    id: revision.id,
    kind: revision.kind,
    revisionNo: revision.revisionNo,
    status: revision.status,
    createdAt: revision.createdAt,
    reviewDueAt: revision.reviewDueAt,
    answerLate: revision.answerLate,
    serviceAreaCode: revision.serviceAreaCode,
    serviceAreaName: revision.serviceAreaName,
    serviceAreaOutside: revision.serviceAreaOutside,
    serviceAreaClosed: revision.serviceAreaClosed,
    operatingTimezone: revision.operatingTimezone,
    taxRegistration: revision.taxRegistration,
    registerAtSubmission: revision.registerAtSubmission,
    storeNameClaimWords: revision.storeNameClaimWords,
    businessNameFromRegister: revision.businessNameFromRegister,
    content: {
      storeName: content.storeName,
      businessName: content.businessName === '' ? '' : `${content.businessName.slice(0, 1)}${DOTS}`,
      phone: tail(content.phone, 3),
      contactEmail:
        email === null ? null : at < 0 ? DOTS : `${email.slice(0, 1)}${DOTS}${email.slice(at)}`,
      address: maskAddress(content.address),
      registeredAddress:
        content.registeredAddress === null ? null : maskAddress(content.registeredAddress),
      identifier:
        content.identifier === null
          ? null
          : {
              scheme: content.identifier.scheme,
              value: tail(content.identifier.value, 3),
              display: tail(content.identifier.value, 3),
            },
      registeredForIndirectTax: content.registeredForIndirectTax,
    },
  };
}
