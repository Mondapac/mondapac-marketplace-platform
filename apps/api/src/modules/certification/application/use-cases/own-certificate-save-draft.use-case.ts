import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_OWN_CERTIFICATE_MANAGE } from '../../contracts/permissions';
import { DRAFT_SAVE_LIMITS } from '../../domain/rate-limits';
import {
  answerValuesOf,
  parseAnswers,
  sameAnswers,
  type AnswerValue,
  type RequirementAnswer,
} from '../../domain/requirement-answer';
import {
  draftEditVerdict,
  isDraftEditable,
  parseDraftContent,
  sameDraftContent,
  type DraftContent,
  type DraftField,
} from '../../domain/seller-certificate';
import {
  invalid,
  ownerOf,
  parseCertificateId,
  parseTypeRevisionId,
  parseWithdrawPending,
  reserveLimits,
  storeFailure,
  logWithdrawnByEdit,
  expiringWithinDaysOf,
  summaryOf,
  withdrawForEdit,
  type CertificateSummary,
  type EditWithdrawsFailure,
  type OwnCertificateDependencies,
  type RateFailure,
  type ValidationFailure,
} from '../own/own-certificate.shared';
import { openAnswers, sealAnswers } from '../own/requirement-answers';
import type { TypeWithRequirements } from '../ports/certificate-type-catalog';
import type {
  DraftWrite,
  StoredAnswer,
  StoredCertificate,
  StoredDraft,
} from '../ports/seller-certificate.repository';

interface Snapshot {
  readonly stored: StoredCertificate;
  readonly answers: readonly StoredAnswer[];
  /** Null when the type cannot be read: a fault, not a refusal of the draft. */
  readonly type: TypeWithRequirements | null;
  readonly faults: readonly DraftField[];
  /** The answers sent, checked against the revision they name; null when none were sent. */
  readonly sent: readonly RequirementAnswer[] | null;
}

export interface OwnCertificateSaveDraftInput {
  readonly certificateId: unknown;
  /** The whole draft: every field present, `null` clears it. */
  readonly draft: unknown;
  /**
   * The type revision whose requirements the form showed (R8), sent with `answers`: any revision of
   * the type that was published. The draft keeps it, and a submit is refused while it is not the
   * published one.
   */
  readonly typeRevisionId?: unknown;
  /**
   * Every answer to that revision's requirements by requirement key, `null` or absent for none;
   * they replace the stored ones. Without both fields the stored answers stay as they are.
   */
  readonly answers?: unknown;
  /**
   * The seller confirmed that a change to a field the pending submission holds withdraws it
   * (design 3.2 row 2). Absent or false: such a change is refused with
   * `certificate.edit-withdraws-submission` and nothing is written.
   */
  readonly withdrawPending?: unknown;
}

/** The draft as the seller gets it back: dates as local dates, the texts in clear. */
export interface DraftView {
  readonly issuerId: string | null;
  readonly certificateNumber: string | null;
  readonly issueDate: string | null;
  readonly expiryDate: string | null;
  readonly selfDeclared: boolean | null;
  readonly selfDeclarationNote: string | null;
}

export function draftViewOf(draft: DraftContent): DraftView {
  return {
    issuerId: draft.issuerId,
    certificateNumber: draft.certificateNumber,
    issueDate: draft.issueDate === null ? null : draft.issueDate.toString(),
    expiryDate: draft.expiryDate === null ? null : draft.expiryDate.toString(),
    selfDeclared: draft.selfDeclared,
    selfDeclarationNote: draft.selfDeclarationNote,
  };
}

export interface OwnCertificateSaveDraftOutput {
  readonly certificate: CertificateSummary;
  readonly draft: DraftView;
  /** The type revision the draft has seen, and the answers to its requirements, as stored. */
  readonly typeRevisionId: string | null;
  readonly answers: Readonly<Record<string, AnswerValue>>;
  /** The pending submission this save withdrew (cause `edited`), or null. */
  readonly withdrawnSubmissionId: string | null;
}

export type OwnCertificateSaveDraftFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'certificate.not-found' }
  | { readonly code: 'certificate.not-editable' }
  | EditWithdrawsFailure
  | { readonly code: 'conflict.stale' }
  | RateFailure
  | ValidationFailure;

/**
 * `own-certificate.save-draft` (design 3.1, 7.2): the seller replaces the working copy of a
 * certificate: the issuer from the registry of the same type and Market, the certificate number
 * and the self-declaration note (both encrypted under the seller's key), the issue and expiry
 * local dates, the self-declaration tick and the answers to the type's requirements with the
 * revision the seller has seen (build brief 1.3). Spends one save of the account's limits. While a
 * submission is pending (first review, correction or renewal), a save that changes a value is
 * withdraw by edit (design 3.2 row 2, slice 8): refused with `certificate.edit-withdraws-submission`
 * until the seller confirms with `withdrawPending`, then the submission is withdrawn (cause
 * `edited`) and the draft written in one unit and one version step; the approved submission of a
 * renewal stays valid and untouched. A save that changes nothing while pending writes nothing.
 * Rule: key `certification.own-certificate.manage`; an acting-as session is refused; a
 * certificate of another seller is the same `certificate.not-found` as an unknown id.
 */
export class OwnCertificateSaveDraft extends UseCase<
  OwnCertificateSaveDraftInput,
  OwnCertificateSaveDraftOutput,
  OwnCertificateSaveDraftFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.own-certificate-save-draft',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_OWN_CERTIFICATE_MANAGE.key] },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnCertificateDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OwnCertificateSaveDraftInput,
  ): Promise<Result<OwnCertificateSaveDraftOutput, OwnCertificateSaveDraftFailure>> {
    const owner = ownerOf(context, { write: true });
    if (owner === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const certificateId = parseCertificateId(input.certificateId);
    if (certificateId === null) return invalid('certificateId', 'format');
    const parsed = parseDraftContent(input.draft);
    if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
    const draft = parsed.value;
    const withdrawConfirmed = parseWithdrawPending(input.withdrawPending);
    if (withdrawConfirmed === null) return invalid('withdrawPending', 'type');
    // The answers mean nothing without the revision they answer, nor the revision without them.
    const withAnswers = input.answers !== undefined;
    if (withAnswers !== (input.typeRevisionId !== undefined)) {
      return invalid(withAnswers ? 'typeRevisionId' : 'answers', 'required');
    }
    const seen = withAnswers ? parseTypeRevisionId(input.typeRevisionId) : null;
    if (withAnswers && seen === null) return invalid('typeRevisionId', 'format');

    const { deps } = this;
    const throttled = await reserveLimits(
      deps,
      context,
      DRAFT_SAVE_LIMITS.map((limit) => ({ limit, subject: owner.accountId })),
    );
    if (throttled !== null) return err(throttled);

    const { market } = context;
    const read = await deps.unitOfWork
      .run<Snapshot | null, never>(
        market,
        async () => {
          const stored = await deps.certificates.findOwn(market, owner.sellerId, certificateId);
          if (stored === null) return ok(null);
          const answers = await deps.certificates.listAnswers(market, certificateId);
          const type = await deps.types.typeById(market, stored.typeId);
          if (type === null) return ok({ stored, answers, type, faults: [], sent: null });
          const faults: DraftField[] = [];
          const issuerFault = await this.#issuerFault(context, type, draft.issuerId);
          if (issuerFault !== null) faults.push({ path: 'issuerId', code: issuerFault });
          let sent: readonly RequirementAnswer[] | null = null;
          if (seen !== null) {
            const asked =
              seen === type.revisionId
                ? type.requirements
                : await deps.types.requirementsOfRevision(market, stored.typeId, seen);
            if (asked === null) faults.push({ path: 'typeRevisionId', code: 'unknown' });
            else {
              const parsedAnswers = parseAnswers(input.answers, asked);
              if (parsedAnswers.ok) sent = parsedAnswers.value;
              else faults.push(...parsedAnswers.error);
            }
          }
          return ok({ stored, answers, type, faults, sent });
        },
        { readOnly: true },
      )
      .catch((error: unknown) => storeFailure(context, 'certification.save-draft.read', error));
    if (!read.ok) return read;
    if (read.value === null) return err({ code: 'certificate.not-found' });
    const { stored, type, faults, sent } = read.value;
    if (type === null) return err({ code: 'access.unavailable' });
    if (faults.length > 0) return err({ code: 'validation.failed', fields: faults });
    const verdict = draftEditVerdict(stored.status, stored.pendingSubmissionId, withdrawConfirmed);
    if (verdict === 'closed') return err({ code: 'certificate.not-editable' });

    const opened = await openAnswers(
      deps.cipher,
      market,
      owner.sellerId,
      'draft-answer-text',
      read.value.answers,
    );
    if (!opened.ok) return err({ code: 'access.denied' });
    // A form that sends no answers (it does not know them) keeps the stored ones. Where the type
    // asks nothing it has shown all there is, so the draft has seen the published revision.
    const next =
      seen !== null && sent !== null
        ? { typeRevisionId: seen, answers: sent }
        : type.requirements.length === 0
          ? { typeRevisionId: type.revisionId, answers: [] }
          : { typeRevisionId: stored.draft.typeRevisionId, answers: opened.value };
    if (verdict !== 'edit') {
      // A pending submission holds the stored draft's values: an unchanged save is no edit. A newer
      // revision seen with the same answers is none either: the submission keeps its own (R8). A
      // save that sends no answers changes none, also where the type stopped asking.
      const unchanged = await this.#sameAsStored(context, owner.sellerId, stored.draft, draft);
      if (!unchanged.ok) return unchanged;
      if (unchanged.value && (seen === null || sameAnswers(next.answers, opened.value))) {
        return ok({
          certificate: summaryOf(
            stored,
            false,
            this.deps.clock.now(),
            expiringWithinDaysOf(this.deps.expiryPolicies.policyFor(context.market)),
          ),
          draft: draftViewOf(draft),
          typeRevisionId: stored.draft.typeRevisionId,
          answers: answerValuesOf(opened.value),
          withdrawnSubmissionId: null,
        });
      }
      if (verdict === 'confirm-withdraw') {
        return err({ code: 'certificate.edit-withdraws-submission' });
      }
    }

    const sealedAnswers = await sealAnswers(
      deps.cipher,
      market,
      owner.sellerId,
      'draft-answer-text',
      next.answers,
    );
    if (!sealedAnswers.ok) return err({ code: 'access.denied' });
    const number =
      draft.certificateNumber === null
        ? ok(null)
        : await deps.cipher.seal(
            market,
            owner.sellerId,
            'draft-certificate-number',
            draft.certificateNumber,
          );
    if (!number.ok) return err({ code: 'access.denied' });
    const note =
      draft.selfDeclarationNote === null
        ? ok(null)
        : await deps.cipher.seal(
            market,
            owner.sellerId,
            'draft-self-declaration-note',
            draft.selfDeclarationNote,
          );
    if (!note.ok) return err({ code: 'access.denied' });

    const now = deps.clock.now();
    const sealed: DraftWrite = {
      issuerId: draft.issuerId,
      certificateNumberCiphertext: number.value,
      issueDate: draft.issueDate,
      expiryDate: draft.expiryDate,
      selfDeclared: draft.selfDeclared,
      selfDeclarationNoteCiphertext: note.value,
      typeRevisionId: next.typeRevisionId,
      answers: sealedAnswers.value,
    };
    const withdrawn = verdict === 'withdraw-then-edit' ? stored.pendingSubmissionId : null;
    const written = await deps.unitOfWork
      .run<CertificateSummary, OwnCertificateSaveDraftFailure>(market, async () => {
        if (withdrawn !== null) {
          // The version guard refuses a record that moved since the read: a reviewer's decision
          // or another edit makes this `conflict.stale`, never a withdrawal of the wrong one.
          await withdrawForEdit(deps, context, owner, stored, now, sealed);
        } else {
          await deps.certificates.saveDraft(market, certificateId, stored.version, sealed, now);
        }
        const saved = await deps.certificates.findOwn(market, owner.sellerId, certificateId);
        if (saved === null) throw new Error('save-draft: the certificate vanished');
        return ok(
          summaryOf(
            saved,
            isDraftEditable(saved.status, saved.pendingSubmissionId),
            now,
            expiringWithinDaysOf(this.deps.expiryPolicies.policyFor(context.market)),
          ),
        );
      })
      .catch((error: unknown) => storeFailure(context, 'certification.save-draft.write', error));
    if (!written.ok) return written;
    logWithdrawnByEdit(context, certificateId, withdrawn);
    return ok({
      certificate: written.value,
      draft: draftViewOf(draft),
      typeRevisionId: next.typeRevisionId,
      answers: answerValuesOf(next.answers),
      withdrawnSubmissionId: withdrawn,
    });
  }

  /** Why the draft cannot name this issuer, or null: it is of this type and `active`. */
  async #issuerFault(
    context: CallContext,
    type: TypeWithRequirements,
    issuerId: Id<'Issuer'> | null,
  ): Promise<string | null> {
    if (issuerId === null) return null;
    if (!type.requiresIssuerRegistry) return 'not-applicable';
    const issuer = await this.deps.types.issuer(context.market, issuerId);
    if (issuer === null || issuer.typeId !== type.typeId) return 'unknown';
    return issuer.state === 'active' ? null : 'not-selectable';
  }

  /** Whether the new draft equals the stored one; the stored texts are opened to compare. */
  async #sameAsStored(
    context: CallContext,
    sellerId: Id<'Seller'>,
    stored: StoredDraft,
    draft: DraftContent,
  ): Promise<Result<boolean, OwnCertificateSaveDraftFailure>> {
    const { market } = context;
    const { cipher } = this.deps;
    const number =
      stored.certificateNumberCiphertext === null
        ? ok(null)
        : await cipher.open(
            market,
            sellerId,
            'draft-certificate-number',
            stored.certificateNumberCiphertext,
          );
    if (!number.ok) return err({ code: 'access.denied' });
    const note =
      stored.selfDeclarationNoteCiphertext === null
        ? ok(null)
        : await cipher.open(
            market,
            sellerId,
            'draft-self-declaration-note',
            stored.selfDeclarationNoteCiphertext,
          );
    if (!note.ok) return err({ code: 'access.denied' });
    return ok(
      sameDraftContent(draft, {
        issuerId: stored.issuerId,
        certificateNumber: number.value,
        issueDate: stored.issueDate,
        expiryDate: stored.expiryDate,
        selfDeclared: stored.selfDeclared,
        selfDeclarationNote: note.value,
      }),
    );
  }
}
