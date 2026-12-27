import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { TAX_CHANGE_KINDS, type TaxChangeKind } from '../../domain/tax-registration-change';
import { SELLERS_TAX_REGISTRATION_MANAGE } from '../../contracts/permissions';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import { changedTime } from '../../domain/tax-registration';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { RegisterCheckRepository } from '../ports/register-check.repository';
import type { SellerPlacedOrders } from '../ports/seller-placed-orders';
import { MAX_TAX_EVIDENCE_FILES, type TaxEvidenceRepository } from '../ports/tax-evidence';
import type { TaxControls } from '../ports/tax-controls';
import type { TaxProfileRepository } from '../ports/tax-profile.repository';
import type { TaxReasonCipher, TaxRegistrationStore } from '../ports/tax-registration.store';
import {
  adminOnSeller,
  confirmableAnswer,
  logOutcome,
  secondAdminMissing,
  MAX_TAX_REASON_CHARS,
  MIN_TAX_REASON_CHARS,
  registerSideOf,
  TAX_DRAFT_MINUTES,
  taxDraftSubject,
  taxSubjectOf,
  taxUnavailable,
  usableEvidence,
  type FieldProblem,
  type RegisterBasis,
  type TaxChangeFailure,
} from '../tax-registration/tax-change-flow';
import { openReportOf } from '../tax-registration/tax-report-flow';

/**
 * The seller from the path and the body as it came: `{ kind, targetPeriodId?, registered,
 * effectiveFrom?, reason, evidenceIds }`.
 */
export interface TaxRegistrationDraftInput {
  readonly sellerId?: unknown;
  readonly body?: unknown;
}

/** A prepared change: nothing has happened yet. */
export interface PreparedTaxChange {
  readonly draftId: Id<'TaxRegistrationChange'>;
  /** What the two-step code is asked for (`sellers.tax-registration.change`). */
  readonly subject: string;
  readonly expiresAt: Temporal.Instant;
  /** Paid orders placed in the time whose answer changes. They stay as they are. */
  readonly ordersAffected: number;
  /** The register is known to say otherwise than the answer that will be in force. */
  readonly registerDiffers: boolean;
}

export interface TaxRegistrationDraftDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly taxProfiles: TaxProfileRepository;
  readonly taxRecords: TaxRegistrationStore;
  readonly taxControls: TaxControls;
  readonly taxEvidence: TaxEvidenceRepository;
  readonly taxReasons: TaxReasonCipher;
  readonly registerChecks: RegisterCheckRepository;
  readonly placedOrders: SellerPlacedOrders;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

const BODY_KEYS = [
  'kind',
  'targetPeriodId',
  'registered',
  'effectiveFrom',
  'reason',
  'evidenceIds',
  'reportId',
] as const;

interface ParsedChange {
  readonly kind: TaxChangeKind;
  readonly target: Id<'TaxRegistrationPeriod'> | null;
  readonly registered: boolean;
  readonly from: Temporal.PlainDate | null;
  readonly reason: string;
  readonly evidenceIds: readonly Id<'TaxEvidenceFile'>[];
  /** The seller's open report the admin saw; null when the page showed none. */
  readonly reportId: Id<'TaxReport'> | null;
}

const missing = (value: unknown): boolean => value === undefined || value === null;

function parseChange(body: unknown): Result<ParsedChange, readonly FieldProblem[]> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err([{ path: '', code: 'type' }]);
  }
  const fields: FieldProblem[] = [];
  const refuse = (path: string, code: string): null => {
    fields.push({ path, code });
    return null;
  };
  for (const key of Object.keys(body).sort()) {
    if (!(BODY_KEYS as readonly string[]).includes(key)) refuse(key.slice(0, 64), 'unknown-field');
  }
  const raw = body as Readonly<Record<(typeof BODY_KEYS)[number], unknown>>;

  const kind = TAX_CHANGE_KINDS.find((known) => known === raw.kind) ?? null;
  if (kind === null) refuse('kind', missing(raw.kind) ? 'required' : 'type');

  const named = kind === 'correct' || kind === 'confirm';
  let target: Id<'TaxRegistrationPeriod'> | null = null;
  if (named) {
    const id =
      typeof raw.targetPeriodId === 'string'
        ? parseId<'TaxRegistrationPeriod'>(raw.targetPeriodId)
        : null;
    if (id?.ok === true) target = id.value;
    else refuse('targetPeriodId', missing(raw.targetPeriodId) ? 'required' : 'format');
  } else if (!missing(raw.targetPeriodId)) refuse('targetPeriodId', 'unexpected');

  const registered = typeof raw.registered === 'boolean' ? raw.registered : null;
  if (registered === null) refuse('registered', missing(raw.registered) ? 'required' : 'type');

  let from: Temporal.PlainDate | null = null;
  if (!missing(raw.effectiveFrom)) {
    if (kind === 'confirm') refuse('effectiveFrom', 'unexpected');
    else if (
      typeof raw.effectiveFrom !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(raw.effectiveFrom)
    ) {
      refuse('effectiveFrom', 'format');
    } else {
      try {
        from = Temporal.PlainDate.from(raw.effectiveFrom, { overflow: 'reject' });
      } catch {
        refuse('effectiveFrom', 'format');
      }
    }
  }

  const reason = typeof raw.reason === 'string' ? raw.reason.trim() : null;
  const length = reason === null ? 0 : [...reason].length;
  if (reason === null) refuse('reason', missing(raw.reason) ? 'required' : 'type');
  else if (length === 0) refuse('reason', 'required');
  else if (length < MIN_TAX_REASON_CHARS) refuse('reason', 'too-short');
  else if (length > MAX_TAX_REASON_CHARS) refuse('reason', 'too-long');

  const evidenceIds: Id<'TaxEvidenceFile'>[] = [];
  const given = raw.evidenceIds;
  if (!Array.isArray(given) || given.length === 0) {
    refuse('evidenceIds', missing(given) || Array.isArray(given) ? 'required' : 'type');
  } else if (given.length > MAX_TAX_EVIDENCE_FILES) refuse('evidenceIds', 'too-many');
  else {
    for (const value of given as unknown[]) {
      const id = typeof value === 'string' ? parseId<'TaxEvidenceFile'>(value) : null;
      if (id?.ok === true && !evidenceIds.includes(id.value)) evidenceIds.push(id.value);
      else {
        refuse('evidenceIds', 'format');
        break;
      }
    }
  }
  let reportId: Id<'TaxReport'> | null = null;
  if (!missing(raw.reportId)) {
    const id = typeof raw.reportId === 'string' ? parseId<'TaxReport'>(raw.reportId) : null;
    if (id?.ok === true) reportId = id.value;
    else refuse('reportId', 'format');
  }
  if (fields.length > 0 || kind === null || registered === null || reason === null) {
    return err(fields);
  }
  return ok({ kind, target, registered, from, reason, evidenceIds, reportId });
}

/** What unit 1 found out about the change. */
interface Judged {
  readonly profileVersion: number;
  readonly zone: string;
  readonly index: IdentifierIndexKey | null;
  readonly register: RegisterBasis;
  readonly registerDiffers: boolean;
  readonly spans: ReturnType<typeof changedTime>;
}

/**
 * `sellers.tax-registration-draft`: an admin prepares one change of a seller's tax registration
 * (ADR-0073 decision 10.1). Rule `permissions [sellers.tax-registration.manage]`, an admin session,
 * never acting as a seller. Nothing about the seller changes: the values are checked against the
 * stored periods, the paid orders of the changed time are counted, the reason is encrypted, and one
 * immutable draft is stored for 30 minutes. The answer names the subject the two-step code must be
 * given for, so the code covers these values only.
 *
 * - `first`, `change`, `correct`: an approved seller; the rules are `SellerTaxProfile.amend`;
 * - `confirm`: the answer stands although the register says otherwise or says nothing; also for an
 *   application under review, whose approval a difference holds (decision 3.3).
 *
 * The request names the seller's open report the admin saw, or none. Another one is `conflict.stale`: the
 * change ends the open report, and nobody answers a report unseen.
 *
 * Without the number of orders no draft is stored: the admin must see it first (decision 2.7).
 */
export class TaxRegistrationDraftPrepare extends UseCase<
  TaxRegistrationDraftInput,
  PreparedTaxChange,
  TaxChangeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.tax-registration-draft',
    rule: { kind: 'permissions', allOf: [SELLERS_TAX_REGISTRATION_MANAGE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxRegistrationDraftDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: TaxRegistrationDraftInput,
  ): Promise<Result<PreparedTaxChange, TaxChangeFailure>> {
    const result = await this.prepare(context, input ?? {});
    logOutcome(context, 'sellers.tax-registration-draft', result);
    return result;
  }

  private async prepare(
    context: CallContext,
    input: TaxRegistrationDraftInput,
  ): Promise<Result<PreparedTaxChange, TaxChangeFailure>> {
    const who = adminOnSeller(context, input.sellerId);
    if (!who.ok) return who;
    const { accountId, sellerId } = who.value;
    const parsed = parseChange(input.body);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
    const change = parsed.value;
    if (await secondAdminMissing(this.deps, context, accountId)) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    const { market } = context;
    const { unitOfWork, taxProfiles, taxRecords, taxEvidence, ids, clock } = this.deps;
    try {
      const judged = await unitOfWork.run<Judged, TaxChangeFailure>(
        market,
        async () => {
          const files = await taxEvidence.find(market, sellerId, change.evidenceIds);
          if (!usableEvidence(files, change.evidenceIds, accountId)) {
            return err({ code: 'tax.evidence-not-found' });
          }
          return this.judge(context, sellerId, accountId, change);
        },
        { readOnly: true },
      );
      if (!judged.ok) return judged;
      const { spans, ...basis } = judged.value;

      const ordersAffected =
        spans.length === 0 ? 0 : await this.deps.placedOrders.countIn(context, sellerId, spans);
      if (ordersAffected === null) return err({ code: 'sellers.unavailable' });
      const sealed = await this.deps.taxReasons.seal(market, sellerId, change.reason);
      if (!sealed.ok) return err({ code: 'sellers.unavailable' });

      const draft = {
        id: ids.next<'TaxRegistrationChange'>(),
        sellerId,
        kind: change.kind,
        targetPeriodId: change.target,
        registered: change.registered,
        effectiveFromLocal: change.from,
        zone: basis.zone,
        profileVersion: basis.profileVersion,
        identifierIndex: basis.index,
        standingVersion: basis.register.standingVersion,
        registerCheckedAt: basis.register.checkedAt,
        ordersAffected,
        reason: sealed.value,
        evidenceIds: change.evidenceIds,
        accountId,
        createdAt: clock.now(),
      };
      const stored = await unitOfWork.run<void, TaxChangeFailure>(market, async () => {
        const profile = await taxProfiles.findBySellerId(market, sellerId);
        if (profile?.version !== basis.profileVersion) return err({ code: 'conflict.stale' });
        const report = await openReportOf(taxRecords, market, sellerId);
        if ((report?.id ?? null) !== change.reportId) return err({ code: 'conflict.stale' });
        await taxRecords.addDraft(market, draft);
        return ok(undefined);
      });
      if (!stored.ok) return stored;
      return ok({
        draftId: draft.id,
        subject: taxDraftSubject(draft),
        expiresAt: draft.createdAt.add({ minutes: TAX_DRAFT_MINUTES }),
        ordersAffected,
        registerDiffers: basis.registerDiffers,
      });
    } catch (error) {
      return taxUnavailable(context, 'draft-failed', error);
    }
  }

  /** The change tried on the stored periods; nothing is written. */
  private async judge(
    context: CallContext,
    sellerId: Id<'Seller'>,
    accountId: Id<'Account'>,
    change: ParsedChange,
  ): Promise<Result<Judged, TaxChangeFailure>> {
    const { market } = context;
    const now = this.deps.clock.now();
    const subject = await taxSubjectOf(this.deps, market, sellerId);
    if (subject === null) return err({ code: 'file.not-found' });
    const { profile, approved } = subject;
    const profileVersion = profile.version;
    const side = await registerSideOf(this.deps, market, sellerId, subject, now);
    const differs = (inForce: boolean | null): boolean =>
      side.register !== null && inForce !== null && side.register !== inForce;
    if (change.kind === 'confirm') {
      const answer = await confirmableAnswer(
        this.deps.taxRecords,
        market,
        sellerId,
        subject,
        change.target!,
        side.check,
        now,
      );
      if (!answer.ok) return answer;
      const { registered, zone, index } = answer.value;
      if (registered !== change.registered) return err({ code: 'conflict.stale' });
      return ok({
        profileVersion,
        zone,
        index,
        register: side,
        registerDiffers: differs(registered),
        spans: [],
      });
    }
    if (approved === null) return err({ code: 'seller-access.wrong-state' });
    const before = profile.periods;
    const zone = approved.operatingTimezone;
    const amended = profile.amend({
      kind: change.kind,
      periodId: this.deps.ids.next<'TaxRegistrationPeriod'>(),
      targetPeriodId: change.target,
      registeredForIndirectTax: change.registered,
      effectiveFromLocal: change.from,
      zone,
      accountId,
      now,
    });
    if (!amended.ok) return amended;
    const spans = changedTime(before, profile.periods, now);
    return ok({
      profileVersion,
      zone,
      index: approved.identifierIndex,
      register: side,
      registerDiffers: differs(profile.asOf(now)?.registeredForIndirectTax ?? null),
      spans,
    });
  }
}
