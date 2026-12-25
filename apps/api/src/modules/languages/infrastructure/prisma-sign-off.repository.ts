import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LegalSignOffRecord,
  NativeReviewRecord,
  SignOffRepository,
} from '../application/ports/sign-off.repository';
import { LEGAL_PAGES, type SignedEnglish } from '../domain/publish-gate';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const dayToDate = (day: Temporal.PlainDate): Date => new Date(`${day.toString()}T00:00:00Z`);
const dateToDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

interface LegalRow {
  readonly id: string;
  readonly lawyerName: string;
  readonly signedOn: Date;
  readonly pages: unknown;
  readonly fileKey: string;
  readonly fileSha256: Uint8Array;
  readonly fileSize: number;
  readonly createdAt: Date;
  readonly createdByAccountId: string;
}

/** The signed content hashes of the pages the code knows; a page it no longer has is left out. */
function pagesOf(value: unknown): SignedEnglish {
  const stored = (value ?? {}) as Readonly<Record<string, unknown>>;
  return Object.fromEntries(
    LEGAL_PAGES.flatMap((page) => {
      const signed = Object.hasOwn(stored, page) ? stored[page] : undefined;
      return typeof signed === 'string' ? [[page, signed]] : [];
    }),
  );
}

const legalOf = (row: LegalRow): LegalSignOffRecord => ({
  id: row.id as Id<'LegalSignOff'>,
  lawyerName: row.lawyerName,
  signedOn: dateToDay(row.signedOn),
  pages: pagesOf(row.pages),
  fileKey: row.fileKey,
  fileSha256: Buffer.from(row.fileSha256),
  fileSize: row.fileSize,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdByAccountId as Id<'Account'>,
});

/**
 * {@link SignOffRepository} on `languages.site_legal_sign_offs` and `languages.native_reviews`, both
 * insert-only (triggers), scoped by `marketId` in every `where`.
 */
export class PrismaSignOffRepository implements SignOffRepository {
  constructor(private readonly prisma: PrismaService) {}

  async newestLegal(market: MarketContext): Promise<LegalSignOffRecord | null> {
    const row = await this.prisma.tx(market).languagesSiteLegalSignOff.findFirst({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return row === null ? null : legalOf(row);
  }

  async findLegal(
    market: MarketContext,
    id: Id<'LegalSignOff'>,
  ): Promise<LegalSignOffRecord | null> {
    const row = await this.prisma.tx(market).languagesSiteLegalSignOff.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : legalOf(row);
  }

  async addLegal(market: MarketContext, record: LegalSignOffRecord): Promise<void> {
    await this.prisma.tx(market).languagesSiteLegalSignOff.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        lawyerName: record.lawyerName,
        signedOn: dayToDate(record.signedOn),
        pages: { ...record.pages },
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
