import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_OWN_CERTIFICATE_VIEW } from '../../contracts/permissions';
import {
  answersThatFit,
  answerValuesOf,
  requirementChanges,
  type AnswerValue,
  type RequirementChange,
} from '../../domain/requirement-answer';
import { isDraftEditable } from '../../domain/seller-certificate';
import type { TypeRequirement } from '../../domain/type-requirement';
import {
  detailExtrasOf,
  factsOf,
  listExtrasOf,
  type CertificateDetailExtras,
  type SellerCertificateListItem,
} from '../own/own-certificate-view';
import {
  documentViewOf,
  invalid,
  ownerOf,
  parseCertificateId,
  storeFailure,
  expiringWithinDaysOf,
  summaryOf,
  type DocumentView,
  type OwnCertificateDependencies,
  type ValidationFailure,
} from '../own/own-certificate.shared';
import { openAnswers } from '../own/requirement-answers';
import type { DraftView } from './own-certificate-save-draft.use-case';

export interface OwnCertificateReadInput {
  readonly certificateId: unknown;
}

/**
 * What the type asks besides the certificate, and the seller's answers (build brief 1.3). The
 * draft keeps the revision the seller has seen; `changed` is true while the published one is
 * another, and then a submit is refused until the seller saves the draft with the published one
 * (R8). A pending submission keeps its own revision, whatever this says.
 */
export interface CertificateRequirementsView {
  readonly publishedRevisionId: string;
  /** Null for a draft older than the requirements. */
  readonly seenRevisionId: string | null;
  readonly changed: boolean;
  /** What is new since the seen revision; empty when only the type's other texts changed. */
  readonly changes: readonly RequirementChange[];
  /** The published revision's requirements, in the order shown. */
  readonly items: readonly TypeRequirement[];
  /**
   * The stored answers by requirement key that still answer `items`: one to a removed requirement,
   * of another kind or for a choice no longer offered is left out. A file requirement is answered
   * by the `documents` with its `requirementKey`.
   */
  readonly answers: Readonly<Record<string, AnswerValue>>;
}

export interface OwnCertificateReadOutput extends CertificateDetailExtras {
  readonly certificate: SellerCertificateListItem;
  readonly draft: DraftView;
  readonly documents: readonly DocumentView[];
  readonly requirements: CertificateRequirementsView;
}

export type OwnCertificateReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'certificate.not-found' }
  | { readonly code: 'conflict.stale' }
  | ValidationFailure;

/**
 * `own-certificate.read` (certification design 7.2, 3.3): one of the seller's own certificates
 * with its draft (the number and the note decrypted under the seller's key) and the files on the
 * draft, what the type asks with the seller's answers and what is new in it since the draft was
 * last saved, and what the status page needs (seller pages design 13): the latest decision with the
 * Market's reason label, next step and the reviewer's text to the seller, a short history (no
 * admin, no note) and the approved values beside a renewal. Rule: key
 * `certification.own-certificate.view`; another seller's certificate and an
 * unknown id answer one `certificate.not-found`. The answer carries personal data, so the route
 * sends `Cache-Control: no-store`.
 */
export class OwnCertificateRead extends UseCase<
  OwnCertificateReadInput,
  OwnCertificateReadOutput,
  OwnCertificateReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.own-certificate-read',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_OWN_CERTIFICATE_VIEW.key] },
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
    input: OwnCertificateReadInput,
  ): Promise<Result<OwnCertificateReadOutput, OwnCertificateReadFailure>> {
    const owner = ownerOf(context, { write: false });
    if (owner === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null) return invalid('body', 'type');
    const certificateId = parseCertificateId(input.certificateId);
    if (certificateId === null) return invalid('certificateId', 'format');

    const { deps } = this;
    const { market } = context;
    let expiry;
    let review;
    try {
      expiry = deps.expiryPolicies.policyFor(market);
      review = deps.reviewPolicies.policyFor(market);
    } catch {
      return err({ code: 'access.unavailable' });
    }
    const read = await deps.unitOfWork
      .run(
        market,
        async () => {
          const stored = await deps.certificates.findOwn(market, owner.sellerId, certificateId);
          if (stored === null) return ok(null);
          const type = await deps.types.typeById(market, stored.typeId);
          const seenId = stored.draft.typeRevisionId;
          return ok({
            stored,
            type,
            seen:
              seenId === null || seenId === type?.revisionId
                ? null
                : await deps.types.requirementsOfRevision(market, stored.typeId, seenId),
            answers: await deps.certificates.listAnswers(market, certificateId),
            documents: await deps.certificates.listDocuments(market, certificateId),
            facts: await deps.certificates.viewFacts(market, owner.sellerId, [stored], {
              detail: true,
            }),
          });
        },
        { readOnly: true },
      )
      .catch((error: unknown) =>
        storeFailure(context, 'certification.own-certificate-read', error),
      );
    if (!read.ok) return read;
    if (read.value === null) return err({ code: 'certificate.not-found' });
    const { stored, documents, type } = read.value;
    if (type === null) return err({ code: 'access.unavailable' });
    const facts = factsOf(read.value.facts, stored.id);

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
    const answers = await openAnswers(
      deps.cipher,
      market,
      owner.sellerId,
      'draft-answer-text',
      read.value.answers,
    );
    if (!answers.ok) return err({ code: 'access.denied' });
    const seenRevisionId = stored.draft.typeRevisionId;
    // A draft that has seen no revision has seen no requirement: all of them are new to it.
    const changed =
      seenRevisionId === null ? type.requirements.length > 0 : seenRevisionId !== type.revisionId;

    const now = deps.clock.now();
    const summary = summaryOf(
      stored,
      isDraftEditable(stored.status, stored.pendingSubmissionId),
      now,
      expiringWithinDaysOf(expiry),
    );
    // Decrypted outside any unit, as the draft's fields are.
    const extras = await detailExtrasOf(
      stored,
      summary.status,
      facts,
      review,
      deps.cipher,
      context,
    );
    if (!extras.ok) return extras;
    return ok({
      certificate: { ...summary, ...listExtrasOf(stored, summary.status, facts, expiry, now) },
      draft: {
        issuerId: stored.draft.issuerId,
        certificateNumber: number.value,
        issueDate: stored.draft.issueDate === null ? null : stored.draft.issueDate.toString(),
        expiryDate: stored.draft.expiryDate === null ? null : stored.draft.expiryDate.toString(),
        selfDeclared: stored.draft.selfDeclared,
        selfDeclarationNote: note.value,
      },
      documents: documents.map(documentViewOf),
      requirements: {
        publishedRevisionId: type.revisionId,
        seenRevisionId,
        changed,
        changes: changed ? requirementChanges(read.value.seen ?? [], type.requirements) : [],
        items: type.requirements,
        answers: answerValuesOf(answersThatFit(answers.value, type.requirements)),
      },
      ...extras.value,
    });
  }
}
