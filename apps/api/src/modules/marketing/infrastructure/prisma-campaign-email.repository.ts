import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  CampaignEmailRepository,
  UnapprovedEmail,
} from '../application/ports/campaign-email.repository';
import {
  noRecipients,
  RECIPIENT_STATES,
  unapprovedAudienceOf,
  type CampaignEmailHalt,
  type CampaignEmailKind,
  type CampaignEmailRecord,
  type CampaignEmailStatus,
  type CountedMode,
  type EmailCount,
  type EmailSample,
  type MailTerms,
  type PushTerms,
  type RecipientCounts,
  type RecipientState,
} from '../domain/campaign-email';
import { fromDate, toDate } from './instants';

type Row = Prisma.MarketingCampaignEmailGetPayload<object>;

const orNull = <A, B>(value: A | null, map: (value: A) => B): B | null =>
  value === null ? null : map(value);

/** The texts were written with their channel, which never changes. */
const termsOfRow = (row: Row): MailTerms | PushTerms =>
  row.channel === 'push'
    ? { channel: 'push', texts: row.texts as unknown as PushTerms['texts'] }
    : { channel: 'email', texts: row.texts as unknown as MailTerms['texts'] };

const toEmail = (row: Row): CampaignEmailRecord => ({
  id: row.id as Id<'CampaignEmail'>,
  campaignId: row.campaignId as Id<'Campaign'>,
  kind: row.kind as CampaignEmailKind,
  ...termsOfRow(row),
  linkId: row.linkId as Id<'CampaignLink'>,
  groupId: row.groupId as Id<'CustomerGroup'> | null,
  status: row.status as CampaignEmailStatus,
  version: row.version,
  contentVersion: row.contentVersion,
  // Stored together or not at all (a CHECK).
  count:
    row.countedAt === null
      ? null
      : {
          mode: row.countedMode as CountedMode,
          contentVersion: row.countedContentVersion!,
          audience: row.countedAudience!,
          groupVersion: row.countedGroupVersion,
          at: fromDate(row.countedAt),
        },
  sample:
    row.sampleAt === null
      ? null
      : {
          contentVersion: row.sampleContentVersion!,
          linkPath: row.sampleLinkPath!,
          at: fromDate(row.sampleAt),
        },
  sendAt: orNull(row.sendAt, fromDate),
  sendBy: orNull(row.sendBy, fromDate),
  audienceLimit: row.audienceLimit,
  lastEditedByAccountId: row.lastEditedByAccountId as Id<'Account'>,
  scheduledByAccountId: row.scheduledByAccountId as Id<'Account'> | null,
  approvedByAccountId: row.approvedByAccountId as Id<'Account'> | null,
  startedAt: orNull(row.startedAt, fromDate),
  finishedAt: orNull(row.finishedAt, fromDate),
  halt: row.haltReason as CampaignEmailHalt | null,
  cursor: row.cursorAccountId as Id<'Account'> | null,
  progressAt: orNull(row.progressAt, fromDate),
  results: orNull(row.results, (results) => ({
    ...noRecipients(),
    ...(results as unknown as RecipientCounts),
  })),
  nextWorkAt: orNull(row.nextWorkAt, fromDate),
  createdByAccountId: row.createdByAccountId as Id<'Account'>,
  createdAt: fromDate(row.createdAt),
  updatedAt: fromDate(row.updatedAt),
});

const countData = (count: EmailCount | null) => ({
  countedMode: count?.mode ?? null,
  countedContentVersion: count?.contentVersion ?? null,
  countedAudience: count?.audience ?? null,
  countedGroupVersion: count?.groupVersion ?? null,
  countedAt: orNull(count?.at ?? null, toDate),
});
const sampleData = (sample: EmailSample | null) => ({
  sampleContentVersion: sample?.contentVersion ?? null,
  sampleLinkPath: sample?.linkPath ?? null,
  sampleAt: orNull(sample?.at ?? null, toDate),
});

/** What a change writes: all but the cursor and the results, which the job writes on its own. */
const changeable = (email: CampaignEmailRecord) => ({
  kind: email.kind,
  texts: email.texts as unknown as Prisma.InputJsonObject,
  linkId: email.linkId,
  groupId: email.groupId,
  status: email.status,
  version: email.version,
  contentVersion: email.contentVersion,
  ...countData(email.count),
  ...sampleData(email.sample),
  sendAt: orNull(email.sendAt, toDate),
  sendBy: orNull(email.sendBy, toDate),
  audienceLimit: email.audienceLimit,
  lastEditedByAccountId: email.lastEditedByAccountId,
  scheduledByAccountId: email.scheduledByAccountId,
  approvedByAccountId: email.approvedByAccountId,
  startedAt: orNull(email.startedAt, toDate),
  finishedAt: orNull(email.finishedAt, toDate),
  haltReason: email.halt,
  progressAt: orNull(email.progressAt, toDate),
  nextWorkAt: orNull(email.nextWorkAt, toDate),
  updatedAt: toDate(email.updatedAt),
});

/** {@link CampaignEmailRepository} on `campaign_emails` and `campaign_email_recipients`. */
export class PrismaCampaignEmailRepository implements CampaignEmailRepository {
  constructor(private readonly prisma: PrismaService) {}

  async ofCampaign(market: MarketContext, campaignId: Id<'Campaign'>) {
    const rows = await this.#emails(market).findMany({
      where: { marketId: market.marketId, campaignId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toEmail);
  }

  async find(market: MarketContext, id: Id<'CampaignEmail'>) {
    const row = await this.#emails(market).findFirst({ where: { marketId: market.marketId, id } });
    return orNull(row, toEmail);
  }

  async insert(market: MarketContext, email: CampaignEmailRecord): Promise<void> {
    await this.#emails(market).create({
      data: {
        ...changeable(email),
        id: email.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        campaignId: email.campaignId,
        channel: email.channel,
        createdByAccountId: email.createdByAccountId,
        createdAt: toDate(email.createdAt),
      },
    });
  }

  async update(market: MarketContext, email: CampaignEmailRecord): Promise<boolean> {
    const { count } = await this.#emails(market).updateMany({
      where: { marketId: market.marketId, id: email.id, version: email.version - 1 },
      data: changeable(email),
    });
    return count === 1;
  }

  async deleteDraft(market: MarketContext, id: Id<'CampaignEmail'>, version: number) {
    const { count } = await this.#emails(market).deleteMany({
      where: { marketId: market.marketId, id, version, status: 'DRAFT' },
    });
    return count === 1;
  }

  async saveSample(market: MarketContext, id: Id<'CampaignEmail'>, sample: EmailSample) {
    const { contentVersion } = sample;
    const { count } = await this.#emails(market).updateMany({
      where: { marketId: market.marketId, id, status: 'DRAFT', contentVersion },
      data: sampleData(sample),
    });
    return count === 1;
  }

  async saveCount(market: MarketContext, id: Id<'CampaignEmail'>, count: EmailCount) {
    const { contentVersion } = count;
    const saved = await this.#emails(market).updateMany({
      where: { marketId: market.marketId, id, status: 'DRAFT', contentVersion },
      data: { ...countData(count), nextWorkAt: null },
    });
    return saved.count === 1;
  }

  async askCount(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    version: number,
    at: Temporal.Instant,
  ) {
    const { count } = await this.#emails(market).updateMany({
      where: { marketId: market.marketId, id, status: 'DRAFT', version },
      data: { nextWorkAt: toDate(at) },
    });
    return count === 1;
  }

  async unapprovedBetween(
    market: MarketContext,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ): Promise<readonly UnapprovedEmail[]> {
    const rows = await this.#emails(market).findMany({
      where: {
        marketId: market.marketId,
        sendAt: { gte: toDate(from), lte: toDate(to) },
        approvedByAccountId: null,
        OR: [
          { status: { in: ['SCHEDULED', 'SENDING', 'SENT'] } },
          // Stopped, or waiting for a second person, after a part of it has left.
          { status: { in: ['STOPPED', 'AWAITING_APPROVAL'] }, startedAt: { not: null } },
        ],
      },
    });
    return rows.map(toEmail).map((email) => ({
      id: email.id,
      audience: unapprovedAudienceOf(email),
    }));
  }

  async due(market: MarketContext, now: Temporal.Instant, limit: number) {
    const rows = await this.#emails(market).findMany({
      where: { marketId: market.marketId, nextWorkAt: { lte: toDate(now) } },
      orderBy: [{ nextWorkAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toEmail);
  }

  async advance(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    from: Id<'Account'> | null,
    to: Id<'Account'> | null,
    at: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.#emails(market).updateMany({
      where: {
        marketId: market.marketId,
        id,
        status: { in: ['SCHEDULED', 'SENDING'] },
        cursorAccountId: from,
      },
      // Due again, but behind the emails that have waited longer.
      data: { cursorAccountId: to, progressAt: toDate(at), nextWorkAt: toDate(at) },
    });
    return count === 1;
  }

  async workAgain(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    version: number,
    at: Temporal.Instant | null,
  ): Promise<void> {
    await this.#emails(market).updateMany({
      where: { marketId: market.marketId, id, version },
      data: { nextWorkAt: orNull(at, toDate) },
    });
  }

  async saveResults(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    results: RecipientCounts,
    nextWorkAt: Temporal.Instant,
  ): Promise<void> {
    await this.#emails(market).updateMany({
      where: {
        marketId: market.marketId,
        id,
        status: { in: ['SENT', 'STOPPED'] },
        results: { equals: Prisma.DbNull },
      },
      // The cursor is a customer's id: it goes with the send, not with the numbers.
      data: { results: { ...results }, cursorAccountId: null, nextWorkAt: toDate(nextWorkAt) },
    });
  }

  async recipientsAmong(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlySet<Id<'Account'>>> {
    if (accountIds.length === 0) return new Set();
    const rows = await this.#recipients(market).findMany({
      where: { marketId: market.marketId, emailId: id, accountId: { in: [...accountIds] } },
      select: { accountId: true },
    });
    return new Set(rows.map((row) => row.accountId as Id<'Account'>));
  }

  async addRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
    state: RecipientState,
    at: Temporal.Instant,
  ): Promise<boolean> {
    // ON CONFLICT DO NOTHING: another run was faster, which is an answer.
    const { count } = await this.#recipients(market).createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          emailId: id,
          accountId,
          state,
          at: toDate(at),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async settleRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
    state: RecipientState,
  ): Promise<void> {
    await this.#recipients(market).updateMany({
      where: { marketId: market.marketId, emailId: id, accountId, state: 'TAKEN' },
      data: { state },
    });
  }

  async releaseRecipient(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    accountId: Id<'Account'>,
  ): Promise<void> {
    await this.#recipients(market).deleteMany({
      where: { marketId: market.marketId, emailId: id, accountId, state: 'TAKEN' },
    });
  }

  async countRecipients(
    market: MarketContext,
    ids: readonly Id<'CampaignEmail'>[],
  ): Promise<ReadonlyMap<Id<'CampaignEmail'>, RecipientCounts>> {
    const counts = new Map<Id<'CampaignEmail'>, Record<RecipientState, number>>();
    if (ids.length === 0) return counts;
    const groups = await this.#recipients(market).groupBy({
      by: ['emailId', 'state'],
      where: { marketId: market.marketId, emailId: { in: [...ids] } },
      _count: { _all: true },
    });
    for (const group of groups) {
      const id = group.emailId as Id<'CampaignEmail'>;
      const state = RECIPIENT_STATES.find((one) => one === group.state);
      const of = counts.get(id) ?? noRecipients();
      if (state !== undefined) of[state] = group._count._all;
      counts.set(id, of);
    }
    return counts;
  }

  async purgeRecipients(
    market: MarketContext,
    id: Id<'CampaignEmail'>,
    limit: number,
  ): Promise<number> {
    const rows = await this.#recipients(market).findMany({
      where: { marketId: market.marketId, emailId: id },
      select: { accountId: true },
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    if (rows.length === 0) return 0;
    const { count } = await this.#recipients(market).deleteMany({
      where: {
        marketId: market.marketId,
        emailId: id,
        accountId: { in: rows.map((row) => row.accountId) },
      },
    });
    return count;
  }

  #emails(market: MarketContext) {
    return this.prisma.tx(market).marketingCampaignEmail;
  }

  #recipients(market: MarketContext) {
    return this.prisma.tx(market).marketingCampaignEmailRecipient;
  }
}
