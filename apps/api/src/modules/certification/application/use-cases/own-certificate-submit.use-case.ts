import { canonicalJson, err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_OWN_CERTIFICATE_MANAGE } from '../../contracts/permissions';
import { SellerCertificationSubmitted } from '../../domain/events';
import { SUBMIT_LIMITS } from '../../domain/rate-limits';
import { incompleteRequirements, submissionContentForm } from '../../domain/requirement-answer';
import { normaliseCertificateNumber } from '../../domain/review';
import {
  expiryBoundaryIn,
  incompleteFields,
  submissionContentOf,
  submissionKindFor,
  SUBMISSION_CONTENT_SCHEMA_VERSION,
  type DraftContent,
  type SubmissionKind,
} from '../../domain/seller-certificate';
import { isEligible, limitRefusalOf, type LimitRefusal } from '../../domain/type-limits';
import { isUsableZone } from '../../domain/validity';
import {
  invalid,
  ownerOf,
  parseCertificateId,
  reserveLimits,
  storeFailure,
  type OwnCertificateDependencies,
  type RateFailure,
  type ValidationFailure,
} from '../own/own-certificate.shared';
import { openAnswers, sealAnswers } from '../own/requirement-answers';
import type { IssuerChoice, TypeWithRequirements } from '../ports/certificate-type-catalog';
import type {
  StoredAnswer,
  StoredCertificate,
  StoredDocument,
} from '../ports/seller-certificate.repository';

export interface OwnCertificateSubmitInput {
  readonly certificateId: unknown;
}

export interface OwnCertificateSubmitOutput {
  readonly certificateId: string;
  readonly submissionId: string;
  readonly kind: SubmissionKind;
  readonly submittedAt: string;
}

export type OwnCertificateSubmitFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'certificate.not-found' }
  | { readonly code: 'certificate.has-pending-submission' }
  | { readonly code: 'certificate.not-submittable' }
  /** The published revision is not the one the draft has seen (R8): the read tells what is new. */
  | { readonly code: 'certificate.requirements-changed' }
  | {
      readonly code: 'certificate.incomplete';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'issuer.not-active' }
  | { readonly code: 'type.inactive' }
  | { readonly code: 'certificate.expired' }
  | { readonly code: 'certificate.activity-not-eligible' }
  | LimitRefusal
  | { readonly code: 'seller.zone-missing' }
  | { readonly code: 'conflict.stale' }
  | RateFailure
  | ValidationFailure;

interface Snapshot {
  readonly stored: StoredCertificate;
  readonly documents: readonly StoredDocument[];
  readonly answers: readonly StoredAnswer[];
  readonly type: TypeWithRequirements | null;
  readonly issuer: IssuerChoice | null;
}

/**
 * `own-certificate.submit` (certification design 3.2 row 1): the draft becomes an immutable
 * submission for review. Guards: the record has no pending submission and is `draft`,
 * `changes-needed`, `approved` or `expired` (kind `initial`, `resubmission`, `renewal`); the draft
 * is complete for the type revision in force (issuer from the registry when required, number,
 * expiry date, at least one file when required, the tick for a self-declaration, an answer or a
 * file for every required requirement); that revision is the one the draft has seen, else
 * `certificate.requirements-changed` and nothing is written (R8); every file is
 * clean and the seller's own (by construction of the draft links); the issuer is `active` and of
 * the same type; the expiry boundary in the seller's zone is after now; the dates keep to the type's
 * longest validity and fewest days left; a first certificate's seller holds one of the type's
 * eligible business activities, when it lists any. The submission keeps the content, the answers, the
 * files in order and a keyed content hash over all of them; the record goes `in-review` (a renewal
 * keeps its `approved` or `expired` status with the pending pointer), one history row and the
 * event `seller-certification-submitted.v1` are written in the same unit. Files that join a
 * submission for the first time leave the draft quota. Five submissions per certificate a day.
 * Rule: key `certification.own-certificate.manage`; an acting-as session is refused.
 */
export class OwnCertificateSubmit extends UseCase<
  OwnCertificateSubmitInput,
  OwnCertificateSubmitOutput,
  OwnCertificateSubmitFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.own-certificate-submit',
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
    input: OwnCertificateSubmitInput,
  ): Promise<Result<OwnCertificateSubmitOutput, OwnCertificateSubmitFailure>> {
    const owner = ownerOf(context, { write: true });
    if (owner === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const certificateId = parseCertificateId(input.certificateId);
    if (certificateId === null) return invalid('certificateId', 'format');

    const { deps } = this;
    const { market } = context;
    const throttled = await reserveLimits(
      deps,
      context,
      SUBMIT_LIMITS.map((limit) => ({ limit, subject: certificateId })),
    );
    if (throttled !== null) return err(throttled);

    // 1. Read what the guards need in one snapshot.
    const read = await deps.unitOfWork
      .run<Snapshot | null, never>(
        market,
        async () => {
          const stored = await deps.certificates.findOwn(market, owner.sellerId, certificateId);
          if (stored === null) return ok(null);
          const documents = await deps.certificates.listDocuments(market, certificateId);
          const answers = await deps.certificates.listAnswers(market, certificateId);
          const type = await deps.types.typeById(market, stored.typeId);
          const issuer =
            stored.draft.issuerId === null
              ? null
              : await deps.types.issuer(market, stored.draft.issuerId);
          return ok({ stored, documents, answers, type, issuer });
        },
        { readOnly: true },
      )
      .catch((error: unknown) => storeFailure(context, 'certification.submit.read', error));
    if (!read.ok) return read;
    if (read.value === null) return err({ code: 'certificate.not-found' });
    const { stored, documents, type, issuer } = read.value;
    // Design 7.2: the owner and the clean state are bound by the draft link; the purpose is
    // checked here and again by the link trigger.
    if (documents.some((document) => document.purpose !== 'seller-certificate')) {
      return err({ code: 'access.denied' });
    }
    if (type === null) return err({ code: 'access.unavailable' });
    if (stored.pendingSubmissionId !== null) {
      return err({ code: 'certificate.has-pending-submission' });
    }
    const kind = submissionKindFor(stored.status, stored.pendingSubmissionId);
    if (kind === null) return err({ code: 'certificate.not-submittable' });
    // An inactive type takes no new certificate (AC 19, CERT-03); a record approved before the
    // deactivation may still be renewed or corrected. The approval checks it again under a lock.
    if (type.status !== 'active' && stored.approvedSubmissionId === null) {
      return err({ code: 'type.inactive' });
    }
    // The seller answers what they have seen (R8). A draft older than the requirements has seen
    // none, which is right only while the type asks none.
    const seen = stored.draft.typeRevisionId;
    if (seen === null ? type.requirements.length > 0 : seen !== type.revisionId) {
      return err({ code: 'certificate.requirements-changed' });
    }

    // 2. The draft in clear, and whether it is complete for the type revision in force.
    const number =
      stored.draft.certificateNumberCiphertext === null
        ? ok(null)
        : await deps.cipher.open(
            market,
            owner.sellerId,
            'draft-certificate-number',
            stored.draft.certificateNumberCiphertext,
          );
    if (!number.ok) return err({ code: 'access.denied' });
    const note =
      stored.draft.selfDeclarationNoteCiphertext === null
        ? ok(null)
        : await deps.cipher.open(
            market,
            owner.sellerId,
            'draft-self-declaration-note',
            stored.draft.selfDeclarationNoteCiphertext,
          );
    if (!note.ok) return err({ code: 'access.denied' });
    const draft: DraftContent = {
      issuerId: stored.draft.issuerId,
      certificateNumber: number.value,
      issueDate: stored.draft.issueDate,
      expiryDate: stored.draft.expiryDate,
      selfDeclared: stored.draft.selfDeclared,
      selfDeclarationNote: note.value,
    };
    const opened = await openAnswers(
      deps.cipher,
      market,
      owner.sellerId,
      'draft-answer-text',
      read.value.answers,
    );
    if (!opened.ok) return err({ code: 'access.denied' });
    const answers = opened.value;
    const fileKeys = documents.map((document) => document.requirementKey);
    const missing = [
      ...incompleteFields(type, draft, fileKeys.filter((key) => key === null).length),
      ...incompleteRequirements(type.requirements, answers, fileKeys),
    ];
    if (missing.length > 0) return err({ code: 'certificate.incomplete', fields: missing });
    const content = submissionContentOf(type, draft);

    // 3. The issuer must be active and of this type (a registry type only).
    if (type.requiresIssuerRegistry && type.verificationMode !== 'SELF_DECLARATION') {
      if (issuer === null || issuer.typeId !== stored.typeId || issuer.state !== 'active') {
        return err({ code: 'issuer.not-active' });
      }
    }

    // 4. The seller's zone, and an expiry boundary after now (no already-expired certificate).
    const now = deps.clock.now();
    let zones;
    try {
      zones = await deps.zones.zonesOf(context, [owner.sellerId]);
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const zone = zones.get(owner.sellerId);
    const sellerZone = zone?.zone ?? null;
    const addressZone = zone?.addressZone ?? null;
    if (
      sellerZone === null ||
      addressZone === null ||
      !isUsableZone(sellerZone) ||
      !isUsableZone(addressZone)
    ) {
      return err({ code: 'seller.zone-missing' });
    }
    if (content.expiryDate !== null) {
      const boundary = [
        expiryBoundaryIn(content.expiryDate, sellerZone),
        expiryBoundaryIn(content.expiryDate, addressZone),
      ].reduce((a, b) => (Temporal.Instant.compare(a, b) <= 0 ? a : b));
      if (Temporal.Instant.compare(boundary, now) <= 0) return err({ code: 'certificate.expired' });
      const refused = limitRefusalOf(
        type.limits,
        { issueDate: content.issueDate, expiryDate: content.expiryDate },
        [
          now.toZonedDateTimeISO(sellerZone).toPlainDate(),
          now.toZonedDateTimeISO(addressZone).toPlainDate(),
        ],
      );
      if (refused !== null) return err(refused);
    }

    // A type only some business activities can apply for (build brief 1.1b). A certificate that was
    // approved is renewed or corrected whatever the seller does now, as with an inactive type.
    if (type.limits.eligibleActivityIds.length > 0 && stored.approvedSubmissionId === null) {
      const held = await deps.activities.activityIdsOf(context, owner.sellerId);
      if (held === null) return err({ code: 'access.unavailable' });
      if (!isEligible(type.limits, held)) {
        return err({ code: 'certificate.activity-not-eligible' });
      }
    }

    // 5. Seal the submission's text and hash the content (outside the unit: no crypto inside).
    const sealedNumber =
      content.certificateNumber === null
        ? ok(null)
        : await deps.cipher.seal(
            market,
            owner.sellerId,
            'submission-certificate-number',
            content.certificateNumber,
          );
    if (!sealedNumber.ok) return err({ code: 'access.denied' });
    const sealedNote =
      content.selfDeclarationNote === null
        ? ok(null)
        : await deps.cipher.seal(
            market,
            owner.sellerId,
            'submission-self-declaration-note',
            content.selfDeclarationNote,
          );
    if (!sealedNote.ok) return err({ code: 'access.denied' });
    const sealedAnswers = await sealAnswers(
      deps.cipher,
      market,
      owner.sellerId,
      'submission-answer-text',
      answers,
    );
    if (!sealedAnswers.ok) return err({ code: 'access.denied' });
    const canonical = canonicalJson(
      submissionContentForm(SUBMISSION_CONTENT_SCHEMA_VERSION, {
        typeRevisionId: type.revisionId,
        content,
        answers,
        documents: documents.map((document) => ({
          sha256: document.cleanSha256.toString('hex'),
          requirementKey: document.requirementKey,
        })),
      }),
    );
    if (!canonical.ok) return err({ code: 'access.unavailable' });
    const hashed = await deps.cipher.hash(market, owner.sellerId, canonical.value);
    if (!hashed.ok) return err({ code: 'access.denied' });

    // The keyed index of the normalised number (design 10.2), computed with the other crypto.
    const numberIndexHmac =
      content.certificateNumber === null
        ? null
        : deps.indexKeys.numberHmac(
            market,
            stored.typeId,
            normaliseCertificateNumber(content.certificateNumber),
          );

    // 6. One unit: re-read by version, write the submission, its files, the root, the history
    // row and the event.
    const submissionId = deps.ids.next<'Submission'>();
    const historyId = deps.ids.next<'CertificationHistory'>();
    const toStatus =
      stored.status === 'draft' || stored.status === 'changes-needed' ? 'in-review' : stored.status;
    const unsubmittedBytes = documents
      .filter((document) => !document.submitted)
      .reduce((sum, document) => sum + document.byteSize, 0);
    const written = await deps.unitOfWork
      .run<OwnCertificateSubmitOutput, OwnCertificateSubmitFailure>(market, async () => {
        const current = await deps.certificates.findOwn(market, owner.sellerId, certificateId);
        if (current === null) return err({ code: 'certificate.not-found' } as const);
        if (current.version !== stored.version) return err({ code: 'conflict.stale' } as const);
        // A revision published since the snapshot: the seller has not seen it.
        const published = await deps.types.typeById(market, stored.typeId);
        if (published?.revisionId !== type.revisionId) {
          return err({ code: 'certificate.requirements-changed' } as const);
        }
        await deps.certificates.submit(market, {
          certificateId,
          expectedVersion: stored.version,
          sellerId: owner.sellerId,
          typeId: stored.typeId,
          typeRevisionId: type.revisionId,
          submissionId,
          submissionNo: stored.submissionCount + 1,
          kind,
          issuerId: content.issuerId,
          certificateNumberCiphertext: sealedNumber.value,
          issueDate: content.issueDate,
          expiryDate: content.expiryDate,
          selfDeclared: content.selfDeclared,
          selfDeclarationNoteCiphertext: sealedNote.value,
          contentSchemaVersion: SUBMISSION_CONTENT_SCHEMA_VERSION,
          contentHash: `hmac-sha256:${hashed.value}`,
          numberIndexHmac,
          submittedZone: sellerZone,
          submittedAt: now,
          submittedByAccountId: owner.accountId,
          documents: documents.map(({ id, requirementKey }) => ({ id, requirementKey })),
          answers: sealedAnswers.value,
          fromStatus: stored.status,
          toStatus,
          historyId,
        });
        if (unsubmittedBytes > 0) {
          await deps.certificates.releaseQuota(market, owner.sellerId, unsubmittedBytes, now);
        }
        await deps.outbox.append(context, [
          SellerCertificationSubmitted.record({
            aggregateId: certificateId,
            aggregateVersion: stored.version + 1,
            occurredAt: now,
            payload: {
              sellerCertificationId: certificateId,
              sellerId: owner.sellerId,
              submissionId,
              kind,
            },
          }),
        ]);
        return ok({
          certificateId,
          submissionId,
          kind,
          submittedAt: now.toString(),
        });
      })
      .catch((error: unknown) => storeFailure(context, 'certification.submit.write', error));
    return written;
  }
}
