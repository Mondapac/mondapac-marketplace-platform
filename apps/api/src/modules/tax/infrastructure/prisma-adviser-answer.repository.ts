import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { TaxAdviserAnswer, TaxAdviserLetter } from '../../../generated/prisma/client';
import type { DocumentType } from '../../../platform/documents/document';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import type {
  AdviserAnswerRepository,
  AdviserLetter,
  AdviserLetterRepository,
  AnswerRecord,
  AnswerStamp,
} from '../application/ports/adviser-answers';
import type { AdviserTopic } from '../contracts/adviser-topics.contract';
import type { AdviserVerdict, AnswerContent, AnswerStatus } from '../domain/adviser-answer';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const maybeInstant = (date: Date | null) => (date === null ? null : toInstant(date));

type AnswerRow = TaxAdviserAnswer & { readonly letter: Pick<TaxAdviserLetter, 'purgedAt'> | null };
const WITH_LETTER = { letter: { select: { purgedAt: true } } } as const;

// Only this module writes the rows, and CHECKs hold the closed lists.
const toAnswer = (row: AnswerRow): AnswerRecord => ({
  id: row.id as Id<'TaxAdviserAnswer'>,
  topic: row.topic as AdviserTopic,
  status: row.status as AnswerStatus,
  version: row.version,
  verdict: row.verdict as AdviserVerdict,
  answer: row.answer,
  adviserName: row.adviserName,
  adviserNumber: row.adviserNumber,
  answeredOn: Temporal.PlainDate.from(row.answeredOn.toISOString().slice(0, 10)),
  letterId: row.letterId as Id<'TaxAdviserLetter'> | null,
  letterStored: row.letter !== null && row.letter.purgedAt === null,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
  recordedAt: maybeInstant(row.recordedAt),
  recordedBy: row.recordedBy as Id<'Account'> | null,
  recordReason: row.recordReason,
  endedAt: maybeInstant(row.endedAt),
  endedBy: row.endedBy as Id<'Account'> | null,
  withdrawReason: row.withdrawReason,
});

/** {@link AdviserAnswerRepository} on `tax.adviser_answers`; every query names the Market. */
export class PrismaAdviserAnswerRepository implements AdviserAnswerRepository {
  constructor(private readonly prisma: PrismaService) {}

  #answers(market: MarketContext) {
    return this.prisma.tx(market).taxAdviserAnswer;
  }

  async list(market: MarketContext, limit: number) {
    const rows = await this.#answers(market).findMany({
      where: { marketId: market.marketId },
      include: WITH_LETTER,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toAnswer);
  }

  async current(market: MarketContext) {
    const rows = await this.#answers(market).findMany({
      where: { marketId: market.marketId, status: { in: ['draft', 'recorded'] } },
      include: WITH_LETTER,
    });
    return rows.map(toAnswer);
  }

  async find(market: MarketContext, id: Id<'TaxAdviserAnswer'>) {
    const row = await this.#answers(market).findFirst({
      where: { marketId: market.marketId, id },
      include: WITH_LETTER,
    });
    return row === null ? null : toAnswer(row);
  }

  async confirmed(market: MarketContext, topics: readonly AdviserTopic[]) {
    const rows = await this.#answers(market).findMany({
      where: {
        marketId: market.marketId,
        topic: { in: [...topics] },
        status: 'recorded',
        verdict: 'confirmed',
      },
      select: { topic: true },
    });
    return new Set(rows.map(({ topic }) => topic as AdviserTopic));
  }

  async insertDraft(market: MarketContext, draft: AnswerContent & AnswerStamp) {
    await this.#answers(market).create({
      data: {
        id: draft.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        topic: draft.topic,
        status: 'draft',
        version: 1,
        verdict: draft.verdict,
        answer: draft.answer,
        adviserName: draft.adviserName,
        adviserNumber: draft.adviserNumber,
        answeredOn: new Date(`${draft.answeredOn.toString()}T00:00:00Z`),
        letterId: draft.letterId,
        createdAt: toDate(draft.at),
        createdBy: draft.by,
      },
      select: { id: true },
    });
  }

  async removeDraft(market: MarketContext, id: Id<'TaxAdviserAnswer'>) {
    const { count } = await this.#answers(market).deleteMany({
      where: { marketId: market.marketId, id, status: 'draft' },
    });
    if (count !== 1) throw new StaleAggregateError('TaxAdviserAnswer', id);
  }

  record(market: MarketContext, { id, at, by, reason }: AnswerStamp & { readonly reason: string }) {
    return this.#step(market, id, 'draft', {
      status: 'recorded',
      version: 2,
      recordedAt: toDate(at),
      recordedBy: by,
      recordReason: reason,
    });
  }

  end(
    market: MarketContext,
    { id, at, by, reason }: AnswerStamp & { readonly reason: string | null },
  ) {
    return this.#step(market, id, 'recorded', {
      status: reason === null ? 'replaced' : 'withdrawn',
      version: 3,
      endedAt: toDate(at),
      endedBy: by,
      withdrawReason: reason,
    });
  }

  async #step(
    market: MarketContext,
    id: Id<'TaxAdviserAnswer'>,
    from: AnswerStatus,
    data: object,
  ): Promise<void> {
    const where = { marketId: market.marketId, id, status: from };
    const { count } = await this.#answers(market).updateMany({ where, data });
    if (count !== 1) throw new StaleAggregateError('TaxAdviserAnswer', id);
  }
}

const toLetter = (row: TaxAdviserLetter): AdviserLetter => ({
  id: row.id as Id<'TaxAdviserLetter'>,
  objectKey: row.objectKey,
  dataKeyEnvelope: row.dataKeyEnvelope,
  storedSha256: row.storedSha256,
  mediaType: row.mediaType as DocumentType,
  byteSize: row.byteSize,
  uploadedBy: row.uploadedBy as Id<'Account'>,
  uploadedAt: toInstant(row.uploadedAt),
  purgedAt: maybeInstant(row.purgedAt),
});

/** {@link AdviserLetterRepository} on `tax.adviser_letters`; every query names the Market. */
export class PrismaAdviserLetterRepository implements AdviserLetterRepository {
  constructor(private readonly prisma: PrismaService) {}

  #letters(market: MarketContext) {
    return this.prisma.tx(market).taxAdviserLetter;
  }

  async add(market: MarketContext, letter: AdviserLetter) {
    await this.#letters(market).create({
      data: {
        id: letter.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        objectKey: letter.objectKey,
        dataKeyEnvelope: letter.dataKeyEnvelope,
        storedSha256: Uint8Array.from(letter.storedSha256),
        mediaType: letter.mediaType,
        byteSize: letter.byteSize,
        uploadedBy: letter.uploadedBy,
        uploadedAt: toDate(letter.uploadedAt),
      },
      select: { id: true },
    });
  }

  async find(market: MarketContext, id: Id<'TaxAdviserLetter'>) {
    const row = await this.#letters(market).findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toLetter(row);
  }

  async isUsed(market: MarketContext, id: Id<'TaxAdviserLetter'>) {
    const answer = await this.prisma.tx(market).taxAdviserAnswer.findFirst({
      where: { marketId: market.marketId, letterId: id },
      select: { id: true },
    });
    return answer !== null;
  }

  async removeUnused(market: MarketContext, id: Id<'TaxAdviserLetter'>) {
    const { count } = await this.#letters(market).deleteMany({
      where: { marketId: market.marketId, id, answers: { none: {} } },
    });
    return count === 1;
  }

  async unusedBefore(market: MarketContext, before: Temporal.Instant, limit: number) {
    const rows = await this.#letters(market).findMany({
      where: {
        marketId: market.marketId,
        uploadedAt: { lt: toDate(before) },
        answers: { none: {} },
      },
      orderBy: { uploadedAt: 'asc' },
      take: limit,
    });
    return rows.map(toLetter);
  }

  async endedBefore(market: MarketContext, before: Temporal.Instant, limit: number) {
    const rows = await this.#letters(market).findMany({
      where: {
        marketId: market.marketId,
        purgedAt: null,
        answers: {
          some: {},
          // Not `every`: an answer that has not ended has no end to compare.
          none: { OR: [{ endedAt: null }, { endedAt: { gte: toDate(before) } }] },
        },
      },
      orderBy: { uploadedAt: 'asc' },
      take: limit,
    });
    return rows.map(toLetter);
  }

  async markPurged(market: MarketContext, id: Id<'TaxAdviserLetter'>, at: Temporal.Instant) {
    const { count } = await this.#letters(market).updateMany({
      where: { marketId: market.marketId, id, purgedAt: null },
      data: { purgedAt: toDate(at) },
    });
    return count === 1;
  }
}
