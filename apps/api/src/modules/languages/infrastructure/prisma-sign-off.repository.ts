import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LegalSignOffRecord,
  NativeReviewRecord,
  SignOffRepository,
} from '../application/ports/sign-off.repository';
import type { LegalPage } from '../domain/publish-gate';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const dayToDate = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);
const dateToDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

interface LegalRow {
  readonly id: string;
  readonly languageId: string;
  readonly language: string;
  readonly page: string;
  readonly lawyerName: string;
  readonly signedOn: Date;
  readonly englishFingerprint: string;
  readonly translationFingerprint: string;
  readonly fileKey: string;
  readonly fileSha256: Uint8Array;
  readonly fileSize: number;
  readonly createdAt: Date;
  readonly createdByAccountId: string;
}

const legalOf = (row: LegalRow): LegalSignOffRecord => ({
  id: row.id as Id<'LegalSignOff'>,
  languageId: row.languageId as Id<'MarketLanguage'>,
  language: row.language,
  page: row.page as LegalPage,
  lawyerName: row.lawyerName,
  signedOn: dateToDay(row.signedOn),
  englishFingerprint: row.englishFingerprint,
  translationFingerprint: row.translationFingerprint,
  fileKey: row.fileKey,
  fileSha256: Buffer.from(row.fileSha256),
  fileSize: row.fileSize,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'>,
});

/**
 * {@link SignOffRepository} on `languages.legal_sign_offs` and `languages.native_reviews`, both
 * insert-only (triggers), scoped by `marketId` in every `where`.
 */
export class PrismaSignOffRepository implements SignOffRepository {
  constructor(private readonly prisma: PrismaService) {}

  async newestLegal(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<readonly LegalSignOffRecord[]> {
    const rows = await this.prisma.tx(market).languagesLegalSignOff.findMany({
      where: { marketId: market.marketId, languageId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    const newest = new Map<string, LegalSignOffRecord>();
    for (const row of rows) if (!newest.has(row.page)) newest.set(row.page, legalOf(row));
    return [...newest.values()];
  }

  async findLegal(
    market: MarketContext,
    id: Id<'LegalSignOff'>,
  ): Promise<LegalSignOffRecord | null> {
    const row = await this.prisma.tx(market).languagesLegalSignOff.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : legalOf(row);
  }

  async addLegal(market: MarketContext, record: LegalSignOffRecord): Promise<void> {
    await this.prisma.tx(market).languagesLegalSignOff.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        languageId: record.languageId,
        language: record.language,
        page: record.page,
        lawyerName: record.lawyerName,
        signedOn: dayToDate(record.signedOn),
        englishFingerprint: record.englishFingerprint,
        translationFingerprint: record.translationFingerprint,
        fileKey: record.fileKey,
        fileSha256: new Uint8Array(record.fileSha256),
        fileSize: record.fileSize,
        createdAt: toDate(record.createdAt),
        createdByAccountId: record.createdBy,
      },
    });
  }

  async nativeReview(
    market: MarketContext,
    languageId: Id<'MarketLanguage'>,
  ): Promise<NativeReviewRecord | null> {
    const row = await this.prisma.tx(market).languagesNativeReview.findFirst({
      where: { marketId: market.marketId, languageId },
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'NativeReview'>,
          languageId: row.languageId as Id<'MarketLanguage'>,
          language: row.language,
          reviewer: row.reviewerAccountId as Id<'Account'>,
          signedAt: toInstant(row.signedAt),
        };
  }

  async addNativeReview(market: MarketContext, record: NativeReviewRecord): Promise<boolean> {
    // ON CONFLICT DO NOTHING: a second sign-off of the same language row writes nothing, with no
    // error that would abort the unit.
    const inserted = await this.prisma.tx(market).languagesNativeReview.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          languageId: record.languageId,
          language: record.language,
          reviewerAccountId: record.reviewer,
          signedAt: toDate(record.signedAt),
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }
}
