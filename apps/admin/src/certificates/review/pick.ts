import type { ReviewPage } from './types.ts';

/**
 * The fields the review screen shows, copied out of the API answer. The answer also carries
 * decrypted data this screen does not use (other submissions' numbers and reason texts, the
 * confirmation reference, addresses); none of it travels on to the components. The issuer's
 * registered contacts do: the form that records an issuer's confirmation names one of them.
 */
export function pickReviewPage(body: ReviewPage): ReviewPage {
  const { certificate, submission, scope, confirmation, business, decision } = body;
  return {
    certificate: {
      certificateId: certificate.certificateId,
      sellerId: certificate.sellerId,
      typeCode: certificate.typeCode,
      status: certificate.status,
      version: certificate.version,
      createdAt: certificate.createdAt,
    },
    submission: {
      submissionId: submission.submissionId,
      submissionNo: submission.submissionNo,
      kind: submission.kind,
      pending: submission.pending,
      verificationMode: submission.verificationMode,
      requiresDocument: submission.requiresDocument,
      requiresExpiry: submission.requiresExpiry,
      issuer:
        submission.issuer === null
          ? null
          : {
              issuerId: submission.issuer.issuerId,
              displayName: submission.issuer.displayName,
              state: submission.issuer.state,
              channels: (submission.issuer.channels ?? []).map((channel) => ({
                channelId: channel.channelId,
                kind: channel.kind,
                value: channel.value,
              })),
            },
      certificateNumber: submission.certificateNumber,
      issueDate: submission.issueDate,
      expiryDate: submission.expiryDate,
      selfDeclared: submission.selfDeclared,
      selfDeclarationNote: submission.selfDeclarationNote,
      submittedZone: submission.submittedZone,
      submittedAt: submission.submittedAt,
      requirements: (submission.requirements ?? []).map((asked) => ({
        key: asked.key,
        kind: asked.kind,
        required: asked.required,
        locales: Object.fromEntries(
          Object.entries(asked.locales).map(([locale, text]) => [locale, { title: text.title }]),
        ),
        choices: asked.choices.map(({ key, labels }) => ({ key, labels })),
        answered: asked.answered,
        answer: asked.answer,
      })),
    },
    documents: body.documents.map((doc) => ({
      documentId: doc.documentId,
      position: doc.position,
      mediaType: doc.mediaType,
      byteSize: doc.byteSize,
      pageCount: doc.pageCount,
      requirementKey: doc.requirementKey ?? null,
    })),
    checks: body.checks.map((check) => ({
      code: check.code,
      required: check.required,
      text: check.text ?? null,
      result: check.result,
      recordedAt: check.recordedAt,
    })),
    scope:
      scope === null
        ? null
        : { location: scope.location, scope: scope.scope, recordedAt: scope.recordedAt },
    confirmation:
      confirmation === null
        ? null
        : { confirmedOn: confirmation.confirmedOn, recordedAt: confirmation.recordedAt },
    reasons: {
      'changes-requested': (body.reasons['changes-requested'] ?? []).map((r) => ({
        code: r.code,
        check: r.check,
        nextStep: r.nextStep,
      })),
      declined: (body.reasons.declined ?? []).map((r) => ({
        code: r.code,
        check: r.check,
        nextStep: r.nextStep,
      })),
      revoked: (body.reasons.revoked ?? []).map((r) => ({
        code: r.code,
        check: r.check,
        nextStep: r.nextStep,
      })),
    },
    duplicateHints: body.duplicateHints.map((hint) => ({
      kind: hint.kind,
      certificateId: hint.certificateId,
      storeName: hint.storeName,
    })),
    business: {
      status: business.status,
      ...(business.businessName === undefined ? {} : { businessName: business.businessName }),
      ...(business.storeName === undefined ? {} : { storeName: business.storeName }),
    },
    history: body.history.map((entry) => ({
      fromStatus: entry.fromStatus,
      toStatus: entry.toStatus,
      occurredAt: entry.occurredAt,
      actorKind: entry.actorKind,
      reasonCode: entry.reasonCode,
    })),
    decision:
      decision === null
        ? null
        : {
            outcome: decision.outcome,
            reasonCode: decision.reasonCode,
            decidedAt: decision.decidedAt,
          },
  };
}
