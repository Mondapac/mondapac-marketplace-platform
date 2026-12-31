import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CERTIFICATION_OWN_CERTIFICATE_VIEW } from '../../contracts/permissions';
import { policyWithReminders } from '../../domain/expiry';
import { isEligible } from '../../domain/type-limits';
import type { TypeRequirement } from '../../domain/type-requirement';
import { MAX_DOCUMENTS_PER_REQUIREMENT } from '../../domain/requirement-answer';
import { MAX_DOCUMENTS_PER_CERTIFICATE } from '../../domain/seller-certificate';
import {
  DOCUMENT_MEDIA_TYPES,
  MAX_DOCUMENT_BYTES,
  MAX_PDF_PAGES,
  type DocumentMediaType,
} from '../intake/document-inspection';
import {
  ownerOf,
  storeFailure,
  type OwnCertificateDependencies,
} from '../own/own-certificate.shared';

export type SellerEligibility = 'eligible' | 'not-eligible' | 'unknown';

export interface OwnCertificateOptionsType {
  readonly code: string;
  /** The published revision these settings are from. */
  readonly revisionId: string;
  /** The public name per locale of the published revision. */
  readonly names: Readonly<Record<string, string>>;
  /** What to know before applying, per locale that has one. */
  readonly guides: Readonly<Record<string, string>>;
  /** What the type asks besides the certificate, its number and dates, in the order shown. */
  readonly requirements: readonly TypeRequirement[];
  readonly verificationMode: 'THIRD_PARTY_DOCUMENT' | 'SELF_DECLARATION';
  readonly requiresIssuerRegistry: boolean;
  readonly requiresDocument: boolean;
  readonly requiresExpiry: boolean;
  /** The longest a certificate may run, in months; null is no limit. */
  readonly maxValidityMonths: number | null;
  /** The fewest days a certificate must have left when it is submitted; null is no limit. */
  readonly minDaysLeft: number | null;
  /** Days before the expiry the seller is reminded, largest first (the type's or the Market's). */
  readonly reminderDays: readonly number[];
  /** The business activities that can apply; empty is every seller. */
  readonly eligibleActivityIds: readonly Id<'BusinessActivity'>[];
  /**
   * Whether this seller's activities can apply for a first certificate of the type; `unknown` when
   * they could not be read. An approved certificate can be renewed whatever this says.
   */
  readonly eligibility: SellerEligibility;
  /** The active issuers of the type, for the picker (empty when the type needs no registry). */
  readonly issuers: readonly { readonly issuerId: string; readonly displayName: string }[];
}

/**
 * The limits of a certificate's files, so the panel's help text names no number of its own
 * (seller pages design 7, 13): the intake's real limits.
 */
export interface DocumentLimits {
  readonly mediaTypes: readonly DocumentMediaType[];
  /** Bytes of one file. */
  readonly maxBytes: number;
  /** Files on one certificate. */
  readonly maxFiles: number;
  /** Files on one `file` requirement of the type, within `maxFiles`. */
  readonly maxFilesPerRequirement: number;
  /** Pages of one PDF. */
  readonly maxPdfPages: number;
  /** Bytes of draft files one seller may hold, across certificates. */
  readonly draftQuotaBytes: number;
}

export interface OwnCertificateOptionsOutput {
  readonly types: readonly OwnCertificateOptionsType[];
  readonly documentLimits: DocumentLimits;
}

export type OwnCertificateOptionsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' };

/**
 * `certification-types.read-for-seller` (certification design 7.2): the active types of the
 * Market with their form settings and, for a registry type, the issuers a seller may pick, and the
 * limits of a certificate's files, with whether the seller's business activities can apply. Rule:
 * key `certification.own-certificate.view`; the answer holds nothing personal.
 */
export class OwnCertificateOptions extends UseCase<
  Record<string, never>,
  OwnCertificateOptionsOutput,
  OwnCertificateOptionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'certification.own-certificate-options',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_OWN_CERTIFICATE_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnCertificateDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<OwnCertificateOptionsOutput, OwnCertificateOptionsFailure>> {
    const owner = ownerOf(context, { write: false });
    if (owner === null) return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const marketPolicy = deps.expiryPolicies.policyFor(market);
    const read = await deps.unitOfWork
      .run(
        market,
        async () => {
          const views = await deps.types.activeTypes(market);
          const types: OwnCertificateOptionsType[] = [];
          for (const view of views) {
            const issuers = view.requiresIssuerRegistry
              ? await deps.types.activeIssuers(market, view.typeId)
              : [];
            types.push({
              code: view.code,
              revisionId: view.revisionId,
              names: view.names,
              guides: view.guides,
              requirements: view.requirements,
              verificationMode: view.verificationMode,
              requiresIssuerRegistry: view.requiresIssuerRegistry,
              requiresDocument: view.requiresDocument,
              requiresExpiry: view.requiresExpiry,
              maxValidityMonths: view.limits.maxValidityMonths,
              minDaysLeft: view.limits.minDaysLeft,
              reminderDays: view.requiresExpiry
                ? [
                    ...policyWithReminders(marketPolicy, view.limits.reminderDays)
                      .warningThresholdsDays,
                  ].sort((a, b) => b - a)
                : [],
              eligibleActivityIds: view.limits.eligibleActivityIds,
              eligibility: 'eligible',
              issuers: issuers.map((issuer) => ({
                issuerId: issuer.id,
                displayName: issuer.displayName,
              })),
            });
          }
          return ok({
            types,
            documentLimits: {
              mediaTypes: DOCUMENT_MEDIA_TYPES,
              maxBytes: MAX_DOCUMENT_BYTES,
              maxFiles: MAX_DOCUMENTS_PER_CERTIFICATE,
              maxFilesPerRequirement: MAX_DOCUMENTS_PER_REQUIREMENT,
              maxPdfPages: MAX_PDF_PAGES,
              draftQuotaBytes: deps.draftQuotaBytes,
            },
          });
        },
        { readOnly: true },
      )
      .catch((error: unknown) =>
        storeFailure(context, 'certification.own-certificate-options', error),
      );
    if (!read.ok || read.value.types.every((type) => type.eligibleActivityIds.length === 0)) {
      return read;
    }
    // Outside the unit, and only when a type asks for it.
    const held = await deps.activities.activityIdsOf(context, owner.sellerId);
    return ok({
      ...read.value,
      types: read.value.types.map((type) => ({
        ...type,
        eligibility: eligibilityOf(type.eligibleActivityIds, held),
      })),
    });
  }
}

function eligibilityOf(
  eligibleActivityIds: readonly Id<'BusinessActivity'>[],
  held: readonly Id<'BusinessActivity'>[] | null,
): SellerEligibility {
  if (eligibleActivityIds.length === 0) return 'eligible';
  if (held === null) return 'unknown';
  return isEligible({ eligibleActivityIds }, held) ? 'eligible' : 'not-eligible';
}
