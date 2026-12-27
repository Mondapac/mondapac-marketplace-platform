import { Temporal, err, ok } from '@mondapac/shared-kernel';
import type { ContentHash, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  ApprovedZones,
  BusinessFileRevisionRepository,
  RevisionAddRefused,
} from '../application/ports/business-file-revision.repository';
import type { SealedRevision } from '../application/ports/revision-content-sealer';
import {
  REVISION_AUTHOR_KINDS,
  REVISION_KINDS,
  REVISION_STATUSES,
  WITHDRAW_CAUSES,
  type BusinessFileRevision,
  type RegisterSnapshotOutcome,
  type RevisionAuthorKind,
  type RevisionKind,
  type RevisionStatus,
  type WithdrawCause,
} from '../domain/business-file-revision';
import { identifierIndexKeyOf } from '../domain/business-identifier';
import { REGISTER_MISMATCHES, type RegisterMismatch } from '../domain/register-check';
import type { SealedRevisionContent } from '../domain/sealed';
import type { SubmissionAgreement } from '../domain/submission-agreement';
import { fromLocalDate, toLocalDate } from './local-date';

/** The largest id list one read takes (sellers design 7.1a row 4). */
const MAX_IDS = 100;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const REGISTER_OUTCOMES = ['not-performed', 'active', 'not-found', 'cancelled', 'unavailable'];

/** A stored row that breaks the domain's rules: a fault of the data, never a value to use. */
export class StoredBusinessFileRevisionError extends Error {
  override readonly name = 'StoredBusinessFileRevisionError';
  constructor(column: string) {
    super(`sellers.business_file_revisions holds an invalid ${column}`);
  }
}

/** Every column except the content: a read of metadata never loads the ciphertext. */
const METADATA = {
  id: true,
  sellerId: true,
  kind: true,
  revisionNo: true,
  status: true,
  authorKind: true,
  authorAccountId: true,
  contentSchemaVersion: true,
  contentHash: true,
  identifierIndex: true,
  businessNameFromRegister: true,
  operatingTimezone: true,
  serviceAreaCode: true,
  addressTimezone: true,
  operatingPostcode: true,
  registeredForIndirectTax: true,
  taxEffectiveFromLocal: true,
  taxEffectiveZone: true,
  sellerTermsAcceptanceId: true,
  licenceStatementAcceptanceId: true,
  detailsStatementVersionNo: true,
  reviewDueAt: true,
  registerOutcome: true,
  registerMismatches: true,
  registerCheckedAt: true,
  createdAt: true,
  statusChangedAt: true,
  decidedAt: true,
  decidedByAccountId: true,
  identityDecisionId: true,
  rejectReasonCode: true,
  withdrawCause: true,
  withdrawnByKind: true,
  withdrawnAt: true,
} as const;

interface Row {
  readonly id: string;
  readonly sellerId: string;
  readonly kind: string;
  readonly revisionNo: number;
  readonly status: string;
  readonly authorKind: string;
  readonly authorAccountId: string;
  readonly contentSchemaVersion: number;
  readonly contentHash: string;
  readonly identifierIndex: Uint8Array | null;
  readonly businessNameFromRegister: boolean;
  readonly operatingTimezone: string;
  readonly serviceAreaCode: string;
  readonly addressTimezone: string | null;
  readonly operatingPostcode: string | null;
  readonly registeredForIndirectTax: boolean | null;
  readonly taxEffectiveFromLocal: Date | null;
  readonly taxEffectiveZone: string | null;
  readonly sellerTermsAcceptanceId: string | null;
  readonly licenceStatementAcceptanceId: string | null;
  readonly detailsStatementVersionNo: number | null;
  readonly reviewDueAt: Date | null;
  readonly registerOutcome: string;
  readonly registerMismatches: string[];
  readonly registerCheckedAt: Date | null;
  readonly createdAt: Date;
  readonly statusChangedAt: Date;
  readonly decidedAt: Date | null;
  readonly decidedByAccountId: string | null;
  readonly identityDecisionId: string | null;
  readonly rejectReasonCode: string | null;
  readonly withdrawCause: string | null;
  readonly withdrawnByKind: string | null;
  readonly withdrawnAt: Date | null;
}

const isOneOf = (list: readonly string[], value: string): boolean => list.includes(value);

/** The CHECK `business_file_revisions_agreement_check` keeps the three together. */
function agreementOf(row: Row): SubmissionAgreement | null {
  const {
    sellerTermsAcceptanceId: terms,
    licenceStatementAcceptanceId: licence,
    detailsStatementVersionNo: details,
  } = row;
  if (terms === null && licence === null && details === null) return null;
  if (terms === null || licence === null || details === null) {
    throw new StoredBusinessFileRevisionError('agreement');
  }
  return {
    sellerTermsAcceptanceId: terms as Id<'SellerAcceptance'>,
    licenceStatementAcceptanceId: licence as Id<'SellerAcceptance'>,
    detailsStatementVersionNo: details,
  };
}

function revisionOf(row: Row): BusinessFileRevision {
  if (!isOneOf(REVISION_KINDS, row.kind)) throw new StoredBusinessFileRevisionError('kind');
  if (!isOneOf(REVISION_STATUSES, row.status)) throw new StoredBusinessFileRevisionError('status');
  if (!isOneOf(REVISION_AUTHOR_KINDS, row.authorKind)) {
    throw new StoredBusinessFileRevisionError('author_kind');
  }
  if (!isOneOf(REGISTER_OUTCOMES, row.registerOutcome)) {
    throw new StoredBusinessFileRevisionError('register_outcome');
  }
  if (row.registerMismatches.some((flag) => !isOneOf(REGISTER_MISMATCHES, flag))) {
    throw new StoredBusinessFileRevisionError('register_mismatches');
  }
  if (!/^hmac-sha256:[0-9a-f]{64}$/.test(row.contentHash)) {
    throw new StoredBusinessFileRevisionError('content_hash');
  }
  let withdrawal: BusinessFileRevision['withdrawal'] = null;
  if (row.withdrawCause !== null) {
    if (
      !isOneOf(WITHDRAW_CAUSES, row.withdrawCause) ||
      row.withdrawnByKind === null ||
      !isOneOf(REVISION_AUTHOR_KINDS, row.withdrawnByKind) ||
      row.withdrawnAt === null
    ) {
      throw new StoredBusinessFileRevisionError('withdrawal');
    }
    withdrawal = {
      cause: row.withdrawCause as WithdrawCause,
      byKind: row.withdrawnByKind as RevisionAuthorKind,
      at: toInstant(row.withdrawnAt),
    };
  }
  // The CHECK `business_file_revisions_tax_answer_check` keeps the answer and its zone together.
  if ((row.registeredForIndirectTax === null) !== (row.taxEffectiveZone === null)) {
    throw new StoredBusinessFileRevisionError('tax_effective_zone');
  }
  return {
    id: row.id as Id<'BusinessFileRevision'>,
    sellerId: row.sellerId as Id<'Seller'>,
    kind: row.kind as RevisionKind,
    revisionNo: row.revisionNo,
    status: row.status as RevisionStatus,
    authorKind: row.authorKind as RevisionAuthorKind,
    authorAccountId: row.authorAccountId as Id<'Account'>,
    contentSchemaVersion: row.contentSchemaVersion,
    contentHash: row.contentHash as ContentHash,
    identifierIndex:
      row.identifierIndex === null
        ? null
        : identifierIndexKeyOf(new Uint8Array(row.identifierIndex)),
    businessNameFromRegister: row.businessNameFromRegister,
    operatingTimezone: row.operatingTimezone,
    serviceAreaCode: row.serviceAreaCode,
    addressTimezone: row.addressTimezone,
    taxRegistration:
      row.registeredForIndirectTax === null || row.taxEffectiveZone === null
        ? null
        : {
            registered: row.registeredForIndirectTax,
            effectiveFrom:
              row.taxEffectiveFromLocal === null ? null : toLocalDate(row.taxEffectiveFromLocal),
            zone: row.taxEffectiveZone,
          },
    register: {
      outcome: row.registerOutcome as RegisterSnapshotOutcome,
      mismatches: row.registerMismatches as RegisterMismatch[],
      checkedAt: row.registerCheckedAt === null ? null : toInstant(row.registerCheckedAt),
    },
    operatingPostcode: row.operatingPostcode,
    agreement: agreementOf(row),
    reviewDueAt: row.reviewDueAt === null ? null : toInstant(row.reviewDueAt),
    createdAt: toInstant(row.createdAt),
    statusChangedAt: toInstant(row.statusChangedAt),
    decidedAt: row.decidedAt === null ? null : toInstant(row.decidedAt),
    decidedByAccountId: row.decidedByAccountId as Id<'Account'> | null,
    identityDecisionId: row.identityDecisionId,
    rejectReasonCode: row.rejectReasonCode,
    withdrawal,
  };
}

/**
 * {@link BusinessFileRevisionRepository} on `sellers.business_file_revisions` (data design 3.2).
 * Every statement goes through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where`, and names the seller, so it never reaches another Market's or another seller's row. The
 * insert is `createMany … skipDuplicates` (`ON CONFLICT DO NOTHING`, which covers the partial
 * unique keys too): a refused insert leaves the unit's transaction usable, where a thrown unique
 * violation would abort it. Content is written once; the one later write is `replaceWithoutRegisterName`,
 * and a trigger refuses every other change of it.
 */
export class PrismaBusinessFileRevisionRepository implements BusinessFileRevisionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    revision: BusinessFileRevision,
    sealed: SealedRevision,
  ): Promise<Result<void, RevisionAddRefused>> {
    if (revision.status !== 'pending') {
      throw new RangeError('add: a new revision is pending');
    }
    if (revision.contentHash !== sealed.contentHash) {
      throw new RangeError('add: the revision hash is not the hash of the sealed content');
    }
    const tx = this.prisma.tx(market);
    const { count } = await tx.sellersBusinessFileRevision.createMany({
      data: [
        {
          id: revision.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          sellerId: revision.sellerId,
          kind: revision.kind,
          revisionNo: revision.revisionNo,
          status: revision.status,
          authorKind: revision.authorKind,
          authorAccountId: revision.authorAccountId,
          contentCiphertext: sealed.ciphertext,
          contentSchemaVersion: revision.contentSchemaVersion,
          contentHash: revision.contentHash,
          identifierIndex:
            revision.identifierIndex === null ? null : Buffer.from(revision.identifierIndex),
          businessNameFromRegister: revision.businessNameFromRegister,
          operatingTimezone: revision.operatingTimezone,
          serviceAreaCode: revision.serviceAreaCode,
          addressTimezone: revision.addressTimezone,
          operatingPostcode: revision.operatingPostcode,
          registeredForIndirectTax: revision.taxRegistration?.registered ?? null,
          taxEffectiveFromLocal:
            revision.taxRegistration?.effectiveFrom == null
              ? null
              : fromLocalDate(revision.taxRegistration.effectiveFrom),
          taxEffectiveZone: revision.taxRegistration?.zone ?? null,
          sellerTermsAcceptanceId: revision.agreement?.sellerTermsAcceptanceId ?? null,
          licenceStatementAcceptanceId: revision.agreement?.licenceStatementAcceptanceId ?? null,
          detailsStatementVersionNo: revision.agreement?.detailsStatementVersionNo ?? null,
          reviewDueAt: revision.reviewDueAt === null ? null : toDate(revision.reviewDueAt),
          registerOutcome: revision.register.outcome,
          registerMismatches: [...revision.register.mismatches],
          registerCheckedAt:
            revision.register.checkedAt === null ? null : toDate(revision.register.checkedAt),
          createdAt: toDate(revision.createdAt),
          statusChangedAt: toDate(revision.statusChangedAt),
        },
      ],
      skipDuplicates: true,
    });
    if (count === 1) return ok(undefined);

    // Nothing was written: name the key that was taken (the id, the number, else the pending one).
    const byId = await tx.sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, id: revision.id },
      select: { id: true },
    });
    if (byId !== null) return err({ code: 'revision.id-taken' });
    const byNumber = await tx.sellersBusinessFileRevision.findFirst({
      where: {
        marketId: market.marketId,
        sellerId: revision.sellerId,
        revisionNo: revision.revisionNo,
      },
      select: { id: true },
    });
    if (byNumber !== null) return err({ code: 'revision.number-taken' });
    return err({ code: 'revision.pending-exists' });
  }

  async findLatest(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<BusinessFileRevision | null> {
    const row = await this.prisma.tx(market).sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId },
      orderBy: { revisionNo: 'desc' },
      select: METADATA,
    });
    return row === null ? null : revisionOf(row);
  }

  async findPending(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<BusinessFileRevision | null> {
    const row = await this.prisma.tx(market).sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId, status: 'pending' },
      select: METADATA,
    });
    return row === null ? null : revisionOf(row);
  }

  async findApproved(
    market: MarketContext,
    sellerId: Id<'Seller'>,
  ): Promise<BusinessFileRevision | null> {
    const tx = this.prisma.tx(market);
    // The pointer is the authority (data design 3.1); the revision is read by the id it names.
    const file = await tx.sellersSellerFile.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { approvedRevisionId: true },
    });
    if (file === null || file.approvedRevisionId === null) return null;
    const row = await tx.sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId, id: file.approvedRevisionId },
      select: METADATA,
    });
    return row === null ? null : revisionOf(row);
  }

  async findById(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'BusinessFileRevision'>,
  ): Promise<BusinessFileRevision | null> {
    const row = await this.prisma.tx(market).sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId, id },
      select: METADATA,
    });
    return row === null ? null : revisionOf(row);
  }

  async saveWithdrawal(market: MarketContext, revision: BusinessFileRevision): Promise<boolean> {
    const { withdrawal } = revision;
    if (revision.status !== 'withdrawn' || withdrawal === null) {
      throw new RangeError('saveWithdrawal: the revision must be withdrawn');
    }
    // The guard is in the statement, not in a read before it: only a pending revision changes.
    const { count } = await this.prisma.tx(market).sellersBusinessFileRevision.updateMany({
      where: {
        marketId: market.marketId,
        sellerId: revision.sellerId,
        id: revision.id,
        status: 'pending',
      },
      data: {
        status: 'withdrawn',
        statusChangedAt: toDate(revision.statusChangedAt),
        withdrawCause: withdrawal.cause,
        withdrawnByKind: withdrawal.byKind,
        withdrawnAt: toDate(withdrawal.at),
      },
    });
    return count === 1;
  }

  async saveChangesRequested(
    market: MarketContext,
    revision: BusinessFileRevision,
  ): Promise<boolean> {
    if (revision.status !== 'changes-requested') {
      throw new RangeError('saveChangesRequested: the revision must be changes-requested');
    }
    const { count } = await this.prisma.tx(market).sellersBusinessFileRevision.updateMany({
      where: {
        marketId: market.marketId,
        sellerId: revision.sellerId,
        id: revision.id,
        status: 'pending',
        kind: 'onboarding',
      },
      data: { status: 'changes-requested', statusChangedAt: toDate(revision.statusChangedAt) },
    });
    return count === 1;
  }

  async saveDecision(market: MarketContext, revision: BusinessFileRevision): Promise<boolean> {
    if (
      (revision.status !== 'approved' && revision.status !== 'rejected') ||
      revision.decidedAt === null ||
      revision.identityDecisionId === null
    ) {
      throw new RangeError('saveDecision: the revision must carry an identity decision');
    }
    // The guard is in the statement: only a pending revision is decided, once.
    const { count } = await this.prisma.tx(market).sellersBusinessFileRevision.updateMany({
      where: {
        marketId: market.marketId,
        sellerId: revision.sellerId,
        id: revision.id,
        status: 'pending',
      },
      data: {
        status: revision.status,
        statusChangedAt: toDate(revision.statusChangedAt),
        decidedAt: toDate(revision.decidedAt),
        identityDecisionId: revision.identityDecisionId,
      },
    });
    return count === 1;
  }

  async approvedZones(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, ApprovedZones>> {
    if (sellerIds.length === 0) return new Map();
    if (sellerIds.length > MAX_IDS) throw new RangeError('approvedZones: at most 100 ids');
    const tx = this.prisma.tx(market);
    // The pointer is the authority (data design 3.1); then the revisions it names. Two snapshots
    // are safe: an approved revision's zones never change (A18).
    const pointers = await tx.sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        approvedRevisionId: { not: null },
      },
      select: { sellerId: true, approvedRevisionId: true },
    });
    const revisionIds = pointers.flatMap((row) =>
      row.approvedRevisionId === null ? [] : [row.approvedRevisionId],
    );
    if (revisionIds.length === 0) return new Map();
    const rows = await tx.sellersBusinessFileRevision.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: pointers.map((row) => row.sellerId) },
        id: { in: revisionIds },
      },
      select: {
        id: true,
        sellerId: true,
        operatingTimezone: true,
        addressTimezone: true,
        operatingPostcode: true,
      },
    });
    const byRevision = new Map(rows.map((row) => [row.id, row]));
    const zones = new Map<Id<'Seller'>, ApprovedZones>();
    for (const pointer of pointers) {
      const row = byRevision.get(pointer.approvedRevisionId ?? '');
      // The composite FK keeps the pointer inside the seller's own revisions; a mismatch is a
      // fault of the data, never a zone to give (fail closed: the entry stays absent).
      if (row === undefined || row.sellerId !== pointer.sellerId) continue;
      zones.set(pointer.sellerId as Id<'Seller'>, {
        operatingTimezone: row.operatingTimezone,
        addressTimezone: row.addressTimezone,
        operatingPostcode: row.operatingPostcode,
      });
    }
    return zones;
  }

  async readSealedContent(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'BusinessFileRevision'>,
  ): Promise<SealedRevisionContent | null> {
    const row = await this.prisma.tx(market).sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId, id },
      select: { contentCiphertext: true },
    });
    return row === null ? null : (row.contentCiphertext as SealedRevisionContent);
  }

  async findWithRegisterName(market: MarketContext, sellerId: Id<'Seller'>) {
    const rows = await this.prisma.tx(market).sellersBusinessFileRevision.findMany({
      where: { marketId: market.marketId, sellerId, businessNameFromRegister: true },
      orderBy: { revisionNo: 'asc' },
      select: { id: true, contentCiphertext: true, contentHash: true },
    });
    return rows.map((row) => ({
      id: row.id as Id<'BusinessFileRevision'>,
      sealed: row.contentCiphertext as SealedRevisionContent,
      contentHash: row.contentHash as ContentHash,
    }));
  }

  async replaceWithoutRegisterName(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    id: Id<'BusinessFileRevision'>,
    sealed: SealedRevision,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersBusinessFileRevision.updateMany({
      where: { marketId: market.marketId, sellerId, id, businessNameFromRegister: true },
      data: {
        contentCiphertext: sealed.ciphertext,
        contentHash: sealed.contentHash,
        businessNameFromRegister: false,
      },
    });
    return count === 1;
  }

  async readApprovedContents(market: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    const rows = await this.prisma.tx(market).sellersBusinessFileRevision.findMany({
      where: { marketId: market.marketId, sellerId, status: { in: ['approved', 'superseded'] } },
      orderBy: { revisionNo: 'desc' },
      take: limit,
      select: { status: true, contentCiphertext: true },
    });
    return rows.some((row) => row.status === 'approved')
      ? rows.map((row) => row.contentCiphertext as SealedRevisionContent)
      : [];
  }
}
