import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import {
  VIEW_RECENT_EVENTS,
  VIEW_RECENT_SUBMISSIONS,
  type CertificateViewFacts,
  type NewCertificate,
  type NewDocument,
  type RecordEventFacts,
  type SellerCertificateRepository,
  type SubmissionFacts,
} from '../application/ports/seller-certificate.repository';
import type {
  DraftWrite,
  StoredAnswer,
  StoredCertificate,
  StoredDocument,
  StoredDraft,
  SubmitWrite,
  WithdrawWrite,
} from '../application/ports/seller-certificate.repository';
import type { SubmissionKind, SubmissionOutcome } from '../domain/seller-certificate';
import type { IssuerState, SellerCertificationStatus } from '../domain/validity';
import { fromDay, toDay } from './certificate-dates';
import { answerColumns, toAnswer } from './requirement-answer-rows';

/** The partial unique index of data design 3.4: one open certificate per seller and type (T1). */
const UNIQUE_OPEN_CERTIFICATE = 'seller_certifications_market_id_seller_id_type_id_open_key';

export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
export const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

export const CERTIFICATE_INCLUDE = {
  type: { select: { code: true } },
  pendingSubmission: { select: { kind: true } },
  approvedSubmission: {
    select: {
      issuer: { select: { state: true } },
      decision: { select: { approvedZone: true } },
      typeRevision: { select: { reminderDays: true } },
    },
  },
  _count: { select: { submissions: true } },
} as const;

export const DOCUMENT_INCLUDE = { _count: { select: { submissionLinks: true } } } as const;

export interface CertificateRow {
  id: string;
  sellerId: string;
  typeId: string;
  status: string;
  pendingSubmissionId: string | null;
  approvedSubmissionId: string | null;
  approvedBoundaryAt: Date | null;
  statusChangedAt: Date;
  lastChangedAt: Date;
  createdAt: Date;
  version: number;
  draftIssuerId: string | null;
  draftCertificateNumberCiphertext: string | null;
  draftIssueDate: Date | null;
  draftExpiryDate: Date | null;
  draftSelfDeclared: boolean | null;
  draftSelfDeclarationNoteCiphertext: string | null;
  draftTypeRevisionId: string | null;
  type: { code: string };
  pendingSubmission: { kind: string } | null;
  approvedSubmission: {
    issuer: { state: string } | null;
    decision: { approvedZone: string | null } | null;
    typeRevision: { reminderDays: readonly number[] };
  } | null;
  _count: { submissions: number };
}

/** The newest submission of a record and its decision (design 3.3 `latestOutcome`). */
export interface NewestSubmission {
  readonly id: string;
  readonly outcome: string | null;
}

/**
 * The newest submission of each record, by record id, in one bounded statement: submission numbers
 * run 1..n without gaps (insert-only, `submission_no = count + 1` at submit), so the newest is the
 * row whose number equals the record's count, one lookup each on the unique
 * `(market_id, seller_certification_id, submission_no)` key. At most one row per record.
 */
export async function newestSubmissions(
  prisma: PrismaService,
  market: MarketContext,
  rows: readonly Pick<CertificateRow, 'id' | '_count'>[],
): Promise<ReadonlyMap<string, NewestSubmission>> {
  const keys = rows
    .filter((row) => row._count.submissions > 0)
    .map((row) => ({ sellerCertificationId: row.id, submissionNo: row._count.submissions }));
  if (keys.length === 0) return new Map();
  const found = await prisma.tx(market).certificationSellerCertificationSubmission.findMany({
    where: { marketId: market.marketId, OR: keys },
    select: { id: true, sellerCertificationId: true, decision: { select: { outcome: true } } },
    take: keys.length,
  });
  return new Map(
    found.map((s) => [s.sellerCertificationId, { id: s.id, outcome: s.decision?.outcome ?? null }]),
  );
}

/**
 * The types for which the seller has an open request (design 3.3 `draft-issuer-not-listed`), on the
 * unique partial index `issuer_requests_market_id_seller_id_type_id_open_key`. Ids only.
 */
export async function openIssuerRequestTypes(
  prisma: PrismaService,
  market: MarketContext,
  sellerIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (sellerIds.length === 0) return new Set();
  const rows = await prisma.tx(market).certificationIssuerRequest.findMany({
    where: { marketId: market.marketId, sellerId: { in: [...sellerIds] }, state: 'open' },
    select: { sellerId: true, typeId: true },
    distinct: ['sellerId', 'typeId'],
  });
  return new Set(rows.map((row) => `${row.sellerId}|${row.typeId}`));
}

/**
 * A stored certificate. `openRequests` is the answer of {@link openIssuerRequestTypes} for the
 * certificate's seller: whether a "my issuer is not listed" request of its type is open. `newest`
 * is the answer of {@link newestSubmissions} for the rows read.
 */
export function toCertificate(
  row: CertificateRow,
  openRequests: ReadonlySet<string>,
  newest: ReadonlyMap<string, NewestSubmission>,
): StoredCertificate {
  const draft: StoredDraft = {
    issuerId: row.draftIssuerId as Id<'Issuer'> | null,
    certificateNumberCiphertext: row.draftCertificateNumberCiphertext,
    issueDate: fromDay(row.draftIssueDate),
    expiryDate: fromDay(row.draftExpiryDate),
    selfDeclared: row.draftSelfDeclared,
    selfDeclarationNoteCiphertext: row.draftSelfDeclarationNoteCiphertext,
    typeRevisionId: row.draftTypeRevisionId as Id<'CertificationTypeRevision'> | null,
  };
  return {
    id: row.id as Id<'SellerCertification'>,
    sellerId: row.sellerId as Id<'Seller'>,
    typeId: row.typeId as Id<'CertificationType'>,
    typeCode: row.type.code,
    status: row.status as SellerCertificationStatus,
    pendingSubmissionId: row.pendingSubmissionId as Id<'Submission'> | null,
    pendingKind: (row.pendingSubmission?.kind ?? null) as SubmissionKind | null,
    approvedSubmissionId: row.approvedSubmissionId as Id<'Submission'> | null,
    approvedBoundaryAt: row.approvedBoundaryAt === null ? null : toInstant(row.approvedBoundaryAt),
    approvedZone: row.approvedSubmission?.decision?.approvedZone ?? null,
    approvedIssuerState: (row.approvedSubmission?.issuer?.state ?? null) as IssuerState | null,
    approvedReminderDays: row.approvedSubmission?.typeRevision.reminderDays ?? [],
    issuerRequestOpen: openRequests.has(`${row.sellerId}|${row.typeId}`),
    latestOutcome: latestOutcomeOf(row, newest.get(row.id)),
    submissionCount: row._count.submissions,
    statusChangedAt: toInstant(row.statusChangedAt),
    lastChangedAt: toInstant(row.lastChangedAt),
    createdAt: toInstant(row.createdAt),
    version: row.version,
    draft,
  };
}

function latestOutcomeOf(
  row: CertificateRow,
  newest: NewestSubmission | undefined,
): SubmissionOutcome | null {
  if (newest === undefined || newest.id === row.pendingSubmissionId) return null;
  return newest.outcome as SubmissionOutcome | null;
}

/** The draft columns of the root (data design 3.4) from a stored draft. */
function draftColumns(draft: StoredDraft) {
  return {
    draftIssuerId: draft.issuerId,
    draftCertificateNumberCiphertext: draft.certificateNumberCiphertext,
    draftIssueDate: toDay(draft.issueDate),
    draftExpiryDate: toDay(draft.expiryDate),
    draftSelfDeclared: draft.selfDeclared,
    draftSelfDeclarationNoteCiphertext: draft.selfDeclarationNoteCiphertext,
    draftTypeRevisionId: draft.typeRevisionId,
  };
}

export interface DocumentRow {
  id: string;
  mediaType: string | null;
  byteSize: bigint;
  pageCount: number | null;
  createdAt: Date;
  objectKey: string;
  dataKeyEnvelope: string;
  cleanSha256: Uint8Array | null;
  purpose: string;
  _count: { submissionLinks: number };
}

export function toDocument(
  row: DocumentRow,
  link: { readonly position: number; readonly requirementKey: string | null },
): StoredDocument {
  if (row.cleanSha256 === null || row.mediaType === null) {
    // Only clean files are ever linked (the link trigger): anything else is a fault.
    throw new Error('certification document: a linked file is not clean');
  }
  return {
    id: row.id as Id<'UploadedDocument'>,
    position: link.position,
    mediaType: row.mediaType as StoredDocument['mediaType'],
    byteSize: Number(row.byteSize),
    pageCount: row.pageCount,
    createdAt: toInstant(row.createdAt),
    objectKey: row.objectKey,
    dataKeyEnvelope: row.dataKeyEnvelope,
    cleanSha256: Buffer.from(row.cleanSha256),
    submitted: row._count.submissionLinks > 0,
    purpose: row.purpose,
    requirementKey: link.requirementKey,
  };
}

/** The columns of a submission the seller's own read shows (never an account or an admin). */
const SUBMISSION_VIEW_SELECT = {
  id: true,
  sellerCertificationId: true,
  submissionNo: true,
  kind: true,
  issuerId: true,
  certificateNumberCiphertext: true,
  issueDate: true,
  expiryDate: true,
  submittedAt: true,
  issuer: { select: { displayName: true } },
  decision: {
    select: {
      outcome: true,
      reasonCode: true,
      reasonTextCiphertext: true,
      withdrawCause: true,
      approvedZone: true,
      decidedAt: true,
    },
  },
} as const;

interface SubmissionViewRow {
  id: string;
  sellerCertificationId: string;
  submissionNo: number;
  kind: string;
  issuerId: string | null;
  certificateNumberCiphertext: string | null;
  issueDate: Date | null;
  expiryDate: Date | null;
  submittedAt: Date;
  issuer: { displayName: string } | null;
  decision: {
    outcome: string;
    reasonCode: string | null;
    reasonTextCiphertext: string | null;
    withdrawCause: string | null;
    approvedZone: string | null;
    decidedAt: Date;
  } | null;
}

function toSubmissionFacts(row: SubmissionViewRow): SubmissionFacts {
  return {
    id: row.id as Id<'Submission'>,
    submissionNo: row.submissionNo,
    kind: row.kind as SubmissionKind,
    issuerId: row.issuerId as Id<'Issuer'> | null,
    issuerName: row.issuer?.displayName ?? null,
    certificateNumberCiphertext: row.certificateNumberCiphertext,
    issueDate: fromDay(row.issueDate),
    expiryDate: fromDay(row.expiryDate),
    submittedAt: toInstant(row.submittedAt),
    decision:
      row.decision === null
        ? null
        : {
            outcome: row.decision.outcome as SubmissionOutcome,
            reasonCode: row.decision.reasonCode,
            reasonTextCiphertext: row.decision.reasonTextCiphertext,
            withdrawCause: row.decision.withdrawCause as 'edited' | 'cancelled' | 'revoked' | null,
            approvedZone: row.decision.approvedZone,
            decidedAt: toInstant(row.decision.decidedAt),
          },
  };
}

/**
 * {@link SellerCertificateRepository} on the certificate tables of `certification` (data design
 * 3.4 to 3.13). Every method runs in the open unit of its caller. A write to the root first moves
 * its version with a guarded `updateMany` (which also takes the row lock), so a stale caller
 * throws {@link StaleAggregateError} before it writes anything else.
 */
export class PrismaSellerCertificateRepository implements SellerCertificateRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    certificate: NewCertificate,
  ): Promise<'certificate.exists' | null> {
    const tx = this.prisma.tx(market);
    try {
      await tx.certificationSellerCertification.create({
        data: {
          id: certificate.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: certificate.sellerId,
          typeId: certificate.typeId,
          draftTypeRevisionId: certificate.typeRevisionId,
          status: 'draft',
          statusChangedAt: toDate(certificate.now),
          lastChangedAt: toDate(certificate.now),
          version: 1,
          createdAt: toDate(certificate.now),
        },
        select: { id: true },
      });
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === UNIQUE_OPEN_CERTIFICATE) {
        return 'certificate.exists';
      }
      throw error;
    }
    return null;
  }

  async findOwn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'SellerCertification'>,
  ): Promise<StoredCertificate | null> {
    const row = await this.prisma.tx(market).certificationSellerCertification.findFirst({
      where: { marketId: market.marketId, sellerId, id },
      include: CERTIFICATE_INCLUDE,
    });
    if (row === null) return null;
    return toCertificate(
      row,
      await openIssuerRequestTypes(this.prisma, market, [sellerId]),
      await newestSubmissions(this.prisma, market, [row]),
    );
  }

  async listOwn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    page: { readonly afterId: Id<'SellerCertification'> | null; readonly limit: number },
  ): Promise<readonly StoredCertificate[]> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, sellerId };
    let where: Record<string, unknown> = base;
    if (page.afterId !== null) {
      const cursor = await tx.certificationSellerCertification.findFirst({
        where: { ...base, id: page.afterId },
        select: { createdAt: true },
      });
      if (cursor === null) return [];
      where = {
        ...base,
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: page.afterId } },
        ],
      };
    }
    const rows = await tx.certificationSellerCertification.findMany({
      where,
      include: CERTIFICATE_INCLUDE,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: page.limit,
    });
    const open = await openIssuerRequestTypes(this.prisma, market, [sellerId]);
    const newest = await newestSubmissions(this.prisma, market, rows);
    return rows.map((row) => toCertificate(row, open, newest));
  }

  async viewFacts(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    certificates: readonly StoredCertificate[],
    options: { readonly detail: boolean },
  ): Promise<ReadonlyMap<string, CertificateViewFacts>> {
    const own = certificates.filter((c) => c.sellerId === sellerId);
    if (own.length === 0) return new Map();
    // The detail read is one record's: its two extra statements run per record (Mohammad L7).
    if (options.detail && own.length !== 1) {
      throw new Error('viewFacts: the detail read takes exactly one record');
    }
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, sellerId };

    // The approved and the newest submission of each record: one lookup each on the primary key
    // and on the unique (market, record, number) key (numbers run 1..n without gaps).
    const keys: Record<string, unknown>[] = [];
    for (const c of own) {
      if (c.approvedSubmissionId !== null) keys.push({ id: c.approvedSubmissionId });
      if (c.submissionCount > 0) {
        keys.push({ sellerCertificationId: c.id, submissionNo: c.submissionCount });
      }
    }
    const pinned =
      keys.length === 0
        ? []
        : await tx.certificationSellerCertificationSubmission.findMany({
            where: { ...base, OR: keys },
            select: SUBMISSION_VIEW_SELECT,
            take: keys.length,
          });
    const byId = new Map<string, SubmissionFacts>();
    const byNumber = new Map<string, SubmissionFacts>();
    for (const row of pinned) {
      const facts = toSubmissionFacts(row);
      byId.set(row.id, facts);
      byNumber.set(`${row.sellerCertificationId}|${row.submissionNo}`, facts);
    }

    const draftIssuerIds = [
      ...new Set(own.flatMap((c) => (c.draft.issuerId === null ? [] : [c.draft.issuerId]))),
    ];
    const issuers =
      draftIssuerIds.length === 0
        ? []
        : await tx.certificationIssuer.findMany({
            where: { marketId: market.marketId, id: { in: draftIssuerIds } },
            select: { id: true, displayName: true },
            take: draftIssuerIds.length,
          });
    const issuerNames = new Map(issuers.map((issuer) => [issuer.id, issuer.displayName]));

    const recent = new Map<string, SubmissionFacts[]>();
    const events = new Map<string, RecordEventFacts[]>();
    if (options.detail) {
      for (const c of own) {
        const rows =
          c.submissionCount === 0
            ? []
            : await tx.certificationSellerCertificationSubmission.findMany({
                where: { ...base, sellerCertificationId: c.id },
                select: SUBMISSION_VIEW_SELECT,
                orderBy: { submissionNo: 'desc' },
                take: VIEW_RECENT_SUBMISSIONS,
              });
        recent.set(c.id, rows.map(toSubmissionFacts));
        const changes = await tx.certificationSellerCertificationHistory.findMany({
          where: {
            marketId: market.marketId,
            sellerCertificationId: c.id,
            certificate: { sellerId },
            toStatus: { in: ['expired', 'revoked'] },
          },
          select: { toStatus: true, fromStatus: true, reasonCode: true, occurredAt: true },
          orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
          take: VIEW_RECENT_EVENTS,
        });
        events.set(
          c.id,
          changes
            .filter((row) => row.fromStatus !== row.toStatus)
            .map((row) => ({
              toStatus: row.toStatus as 'expired' | 'revoked',
              reasonCode: row.reasonCode,
              occurredAt: toInstant(row.occurredAt),
            })),
        );
      }
    }

    return new Map(
      own.map((c) => [
        c.id,
        {
          draftIssuerName:
            c.draft.issuerId === null ? null : (issuerNames.get(c.draft.issuerId) ?? null),
          approved:
            c.approvedSubmissionId === null ? null : (byId.get(c.approvedSubmissionId) ?? null),
          newest: byNumber.get(`${c.id}|${c.submissionCount}`) ?? null,
          recent: recent.get(c.id) ?? [],
          events: events.get(c.id) ?? [],
        },
      ]),
    );
  }

  async saveDraft(
    market: MarketContext,
    id: Id<'SellerCertification'>,
    expectedVersion: number,
    draft: DraftWrite,
    now: Temporal.Instant,
  ): Promise<void> {
    const { count } = await this.prisma.tx(market).certificationSellerCertification.updateMany({
      where: { marketId: market.marketId, id, version: expectedVersion },
      data: {
        ...draftColumns(draft),
        lastChangedAt: toDate(now),
        version: expectedVersion + 1,
      },
    });
    if (count !== 1) throw new StaleAggregateError('seller-certification', id);
    await this.#replaceAnswers(market, id, draft);
  }

  async listAnswers(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
  ): Promise<readonly StoredAnswer[]> {
    const rows = await this.prisma.tx(market).certificationSellerDraftAnswer.findMany({
      where: { marketId: market.marketId, sellerCertificationId: certificateId },
      orderBy: { requirementKey: 'asc' },
    });
    return rows.map(toAnswer);
  }

  async deleteNeverSubmitted(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'SellerCertification'>,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const row = await tx.certificationSellerCertification.findFirst({
      where: { marketId: market.marketId, sellerId, id },
      select: { _count: { select: { submissions: true, history: true } } },
    });
    if (row === null || row._count.submissions > 0 || row._count.history > 0) return false;
    await tx.certificationSellerDraftAnswer.deleteMany({
      where: { marketId: market.marketId, sellerCertificationId: id },
    });
    const links = await tx.certificationSellerDraftDocument.findMany({
      where: { marketId: market.marketId, sellerCertificationId: id },
      select: { documentId: true },
    });
    await tx.certificationSellerDraftDocument.deleteMany({
      where: { marketId: market.marketId, sellerCertificationId: id },
    });
    if (links.length > 0) {
      await tx.certificationDocumentIndex.deleteMany({
        where: {
          marketId: market.marketId,
          documentId: { in: links.map((link) => link.documentId) },
        },
      });
      await tx.certificationUploadedDocument.deleteMany({
        where: {
          marketId: market.marketId,
          ownerSellerId: sellerId,
          id: { in: links.map((link) => link.documentId) },
        },
      });
    }
    const { count } = await tx.certificationSellerCertification.deleteMany({
      where: { marketId: market.marketId, sellerId, id },
    });
    return count === 1;
  }

  async listDocuments(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
  ): Promise<readonly StoredDocument[]> {
    const rows = await this.prisma.tx(market).certificationSellerDraftDocument.findMany({
      where: { marketId: market.marketId, sellerCertificationId: certificateId },
      include: { document: { include: DOCUMENT_INCLUDE } },
      orderBy: { position: 'asc' },
    });
    return rows.map((row) => toDocument(row.document, row));
  }

  async findDocumentForRead(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    certificateId: Id<'SellerCertification'>,
    documentId: Id<'UploadedDocument'>,
  ): Promise<StoredDocument | null> {
    const tx = this.prisma.tx(market);
    const owned = await tx.certificationSellerCertification.findFirst({
      where: { marketId: market.marketId, sellerId, id: certificateId },
      select: { id: true },
    });
    if (owned === null) return null;
    const row = await tx.certificationUploadedDocument.findFirst({
      where: {
        marketId: market.marketId,
        id: documentId,
        ownerSellerId: sellerId,
        OR: [
          { draftLinks: { some: { sellerCertificationId: certificateId } } },
          { submissionLinks: { some: { submission: { sellerCertificationId: certificateId } } } },
        ],
      },
      include: {
        ...DOCUMENT_INCLUDE,
        draftLinks: { select: { position: true, requirementKey: true }, take: 1 },
        submissionLinks: { select: { position: true, requirementKey: true }, take: 1 },
      },
    });
    if (row === null) return null;
    const link = row.draftLinks[0] ??
      row.submissionLinks[0] ?? { position: 1, requirementKey: null };
    return toDocument(row, link);
  }

  async addDocument(market: MarketContext, document: NewDocument): Promise<void> {
    const tx = this.prisma.tx(market);
    await this.#moveVersion(market, document.certificateId, document.expectedVersion, document.now);
    const base = { marketId: market.marketId, tenantId: market.tenantId };
    await tx.certificationUploadedDocument.create({
      data: {
        ...base,
        id: document.id,
        ownerSellerId: document.sellerId,
        purpose: 'seller-certificate',
        typeId: document.typeId,
        state: 'clean',
        mediaType: document.mediaType,
        byteSize: BigInt(document.byteSize),
        pageCount: document.pageCount,
        dataKeyEnvelope: document.dataKeyEnvelope,
        objectKey: document.objectKey,
        cleanSha256: Uint8Array.from(document.cleanSha256),
        version: 1,
        createdAt: toDate(document.now),
      },
      select: { id: true },
    });
    await tx.certificationDocumentIndex.create({
      data: {
        ...base,
        documentId: document.id,
        sellerId: document.sellerId,
        indexHmac: Uint8Array.from(document.indexHmac),
      },
      select: { documentId: true },
    });
    await tx.certificationSellerDraftDocument.create({
      data: {
        ...base,
        sellerCertificationId: document.certificateId,
        typeId: document.typeId,
        sellerId: document.sellerId,
        documentId: document.id,
        position: document.position,
        typeRevisionId: document.requirement?.typeRevisionId ?? null,
        requirementKey: document.requirement?.key ?? null,
      },
      select: { documentId: true },
    });
  }

  async removeDocument(
    market: MarketContext,
    certificateId: Id<'SellerCertification'>,
    documentId: Id<'UploadedDocument'>,
    expectedVersion: number,
    now: Temporal.Instant,
  ): Promise<'deleted' | 'unlinked' | 'missing'> {
    const tx = this.prisma.tx(market);
    const link = await tx.certificationSellerDraftDocument.findFirst({
      where: { marketId: market.marketId, sellerCertificationId: certificateId, documentId },
      select: { documentId: true },
    });
    if (link === null) return 'missing';
    await this.#moveVersion(market, certificateId, expectedVersion, now);
    await tx.certificationSellerDraftDocument.deleteMany({
      where: { marketId: market.marketId, sellerCertificationId: certificateId, documentId },
    });
    const held = await tx.certificationSubmissionDocument.count({
      where: { marketId: market.marketId, documentId },
    });
    if (held > 0) return 'unlinked';
    await tx.certificationDocumentIndex.deleteMany({
      where: { marketId: market.marketId, documentId },
    });
    await tx.certificationUploadedDocument.deleteMany({
      where: { marketId: market.marketId, id: documentId },
    });
    return 'deleted';
  }

  async submit(market: MarketContext, write: SubmitWrite): Promise<void> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, tenantId: market.tenantId };
    await this.#moveVersion(market, write.certificateId, write.expectedVersion, write.submittedAt);
    await tx.certificationSellerCertificationSubmission.create({
      data: {
        ...base,
        id: write.submissionId,
        sellerCertificationId: write.certificateId,
        sellerId: write.sellerId,
        typeId: write.typeId,
        typeRevisionId: write.typeRevisionId,
        submissionNo: write.submissionNo,
        kind: write.kind,
        issuerId: write.issuerId,
        certificateNumberCiphertext: write.certificateNumberCiphertext,
        issueDate: toDay(write.issueDate),
        expiryDate: toDay(write.expiryDate),
        selfDeclared: write.selfDeclared,
        selfDeclarationNoteCiphertext: write.selfDeclarationNoteCiphertext,
        contentSchemaVersion: write.contentSchemaVersion,
        contentHash: write.contentHash,
        submittedZone: write.submittedZone,
        submittedAt: toDate(write.submittedAt),
        submittedByAccountId: write.submittedByAccountId,
      },
      select: { id: true },
    });
    if (write.numberIndexHmac !== null) {
      await tx.certificationCertificateNumberIndex.create({
        data: {
          ...base,
          submissionId: write.submissionId,
          sellerId: write.sellerId,
          indexHmac: Uint8Array.from(write.numberIndexHmac),
        },
        select: { submissionId: true },
      });
    }
    if (write.answers.length > 0) {
      await tx.certificationSubmissionAnswer.createMany({
        data: write.answers.map((answer) => ({
          ...answerColumns(market, write.typeRevisionId, answer),
          submissionId: write.submissionId,
        })),
      });
    }
    if (write.documents.length > 0) {
      await tx.certificationSubmissionDocument.createMany({
        data: write.documents.map(({ id: documentId, requirementKey }, index) => ({
          ...base,
          submissionId: write.submissionId,
          typeId: write.typeId,
          sellerId: write.sellerId,
          documentId,
          position: index + 1,
          typeRevisionId: requirementKey === null ? null : write.typeRevisionId,
          requirementKey,
        })),
      });
    }
    await tx.certificationSellerCertificationHistory.create({
      data: {
        ...base,
        id: write.historyId,
        sellerCertificationId: write.certificateId,
        fromStatus: write.fromStatus,
        toStatus: write.toStatus,
        submissionId: write.submissionId,
        actorKind: 'seller',
        actorAccountId: write.submittedByAccountId,
        occurredAt: toDate(write.submittedAt),
      },
      select: { id: true },
    });
    await tx.certificationSellerCertification.updateMany({
      where: { marketId: market.marketId, id: write.certificateId },
      data: {
        status: write.toStatus,
        pendingSubmissionId: write.submissionId,
        ...(write.toStatus === write.fromStatus
          ? {}
          : { statusChangedAt: toDate(write.submittedAt) }),
      },
    });
  }

  async withdraw(market: MarketContext, write: WithdrawWrite): Promise<void> {
    const tx = this.prisma.tx(market);
    const base = { marketId: market.marketId, tenantId: market.tenantId };
    await this.#moveVersion(market, write.certificateId, write.expectedVersion, write.decidedAt);
    await tx.certificationSellerSubmissionDecision.create({
      data: {
        ...base,
        submissionId: write.submissionId,
        outcome: 'withdrawn',
        withdrawCause: write.cause,
        actorKind: 'seller',
        actorAccountId: write.accountId,
        decidedAt: toDate(write.decidedAt),
      },
      select: { submissionId: true },
    });
    await tx.certificationSellerCertificationHistory.create({
      data: {
        ...base,
        id: write.historyId,
        sellerCertificationId: write.certificateId,
        fromStatus: write.fromStatus,
        toStatus: write.toStatus,
        submissionId: write.submissionId,
        actorKind: 'seller',
        actorAccountId: write.accountId,
        reasonCode: write.cause,
        occurredAt: toDate(write.decidedAt),
      },
      select: { id: true },
    });
    await tx.certificationSellerCertification.updateMany({
      where: { marketId: market.marketId, id: write.certificateId },
      data: {
        status: write.toStatus,
        pendingSubmissionId: null,
        ...(write.draft === undefined ? {} : draftColumns(write.draft)),
        ...(write.toStatus === write.fromStatus
          ? {}
          : { statusChangedAt: toDate(write.decidedAt) }),
      },
    });
    if (write.draft !== undefined) {
      await this.#replaceAnswers(market, write.certificateId, write.draft);
    }
  }

  async reserveQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    bytes: number,
    limit: number,
    now: Temporal.Instant,
  ): Promise<boolean> {
    if (bytes > limit) return false;
    const tx = this.prisma.tx(market);
    await tx.certificationSellerDraftQuota.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId,
          draftBytes: 0n,
          updatedAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
    const { count } = await tx.certificationSellerDraftQuota.updateMany({
      where: {
        marketId: market.marketId,
        sellerId,
        draftBytes: { lte: BigInt(limit - bytes) },
      },
      data: { draftBytes: { increment: BigInt(bytes) }, updatedAt: toDate(now) },
    });
    return count === 1;
  }

  async releaseQuota(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    bytes: number,
    now: Temporal.Instant,
  ): Promise<void> {
    const tx = this.prisma.tx(market);
    const { count } = await tx.certificationSellerDraftQuota.updateMany({
      where: { marketId: market.marketId, sellerId, draftBytes: { gte: BigInt(bytes) } },
      data: { draftBytes: { decrement: BigInt(bytes) }, updatedAt: toDate(now) },
    });
    if (count === 1) return;
    await tx.certificationSellerDraftQuota.updateMany({
      where: { marketId: market.marketId, sellerId },
      data: { draftBytes: 0n, updatedAt: toDate(now) },
    });
  }

  /** Replaces the answers of a draft the caller holds the row lock of; none given, they stay. */
  async #replaceAnswers(
    market: MarketContext,
    id: Id<'SellerCertification'>,
    draft: DraftWrite,
  ): Promise<void> {
    const { answers, typeRevisionId } = draft;
    if (answers === undefined) return;
    const tx = this.prisma.tx(market);
    await tx.certificationSellerDraftAnswer.deleteMany({
      where: { marketId: market.marketId, sellerCertificationId: id },
    });
    if (answers.length === 0) return;
    if (typeRevisionId === null) throw new Error('draft answers need the revision they answer');
    const root = await tx.certificationSellerCertification.findFirstOrThrow({
      where: { marketId: market.marketId, id },
      select: { typeId: true },
    });
    await tx.certificationSellerDraftAnswer.createMany({
      data: answers.map((answer) => ({
        ...answerColumns(market, typeRevisionId, answer),
        sellerCertificationId: id,
        typeId: root.typeId,
      })),
    });
  }

  /** Moves the root's version by one when it is still `expected`; the row lock follows. */
  async #moveVersion(
    market: MarketContext,
    id: Id<'SellerCertification'>,
    expected: number,
    now: Temporal.Instant,
  ): Promise<void> {
    const { count } = await this.prisma.tx(market).certificationSellerCertification.updateMany({
      where: { marketId: market.marketId, id, version: expected },
      data: { version: expected + 1, lastChangedAt: toDate(now) },
    });
    if (count !== 1) throw new StaleAggregateError('seller-certification', id);
  }
}
