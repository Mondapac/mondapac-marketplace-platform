import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MailTextAdminRepository,
  MailTextInForce,
  MailTextWrite,
} from '../application/ports/mail-text-admin.repository';
import type {
  MailTextAction,
  MailTextChangeKind,
  MailTextRevision,
  MailTextRow,
  StoredMailText,
} from '../domain/mail-text';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());

/** A stored text, or null; a CHECK keeps the two columns together. */
const storedText = (parts: unknown, fingerprint: string | null): StoredMailText | null =>
  parts === null || fingerprint === null ? null : { text: parts, baseFingerprint: fingerprint };

const json = (text: StoredMailText | null) =>
  text === null ? Prisma.DbNull : (text.text as Prisma.InputJsonValue);

const ROW = {
  id: true,
  mailId: true,
  stateId: true,
  version: true,
  revision: true,
  publishedParts: true,
  publishedBaseFingerprint: true,
  draftParts: true,
  draftBaseFingerprint: true,
  changedAt: true,
  changedByAccountId: true,
} as const;

type StoredRow = Prisma.NotificationsMailTextGetPayload<{ select: typeof ROW }>;
type StoredRevision = Prisma.NotificationsMailTextRevisionGetPayload<object>;

const toRow = (row: StoredRow): MailTextRow => ({
  id: row.id as Id<'MailText'>,
  mailId: row.mailId,
  stateId: row.stateId,
  version: row.version,
  revision: row.revision,
  published: storedText(row.publishedParts, row.publishedBaseFingerprint),
  draft: storedText(row.draftParts, row.draftBaseFingerprint),
  changedAt: instant(row.changedAt),
  changedBy: row.changedByAccountId as Id<'Account'>,
});

const toRevision = (row: StoredRevision): MailTextRevision => ({
  revision: row.revision,
  // CHECKs hold both to their lists.
  action: row.action as MailTextAction,
  changeKind: row.changeKind as MailTextChangeKind,
  text: storedText(row.parts, row.baseFingerprint),
  note: row.note,
  changedAt: instant(row.changedAt),
  changedBy: row.changedByAccountId as Id<'Account'>,
});

/** {@link MailTextAdminRepository} on `notifications.mail_texts` and its revisions, by `marketId`. */
export class PrismaMailTextAdminRepository implements MailTextAdminRepository {
  constructor(private readonly prisma: PrismaService) {}

  private texts(market: MarketContext) {
    return this.prisma.tx(market).notificationsMailText;
  }
  private history(market: MarketContext) {
    return this.prisma.tx(market).notificationsMailTextRevision;
  }

  async all(market: MarketContext) {
    const rows = await this.texts(market).findMany({
      where: { marketId: market.marketId },
      select: ROW,
      orderBy: [{ mailId: 'asc' }, { stateId: 'asc' }],
    });
    return rows.map(toRow);
  }

  async find(market: MarketContext, mailId: string, stateId: string | null) {
    // Not the unique key: Prisma takes no null in a compound one.
    const row = await this.texts(market).findFirst({
      where: { marketId: market.marketId, mailId, stateId },
      select: ROW,
    });
    return row === null ? null : toRow(row);
  }

  async findById(market: MarketContext, id: Id<'MailText'>) {
    const row = await this.texts(market).findFirst({
      where: { marketId: market.marketId, id },
      select: ROW,
    });
    return row === null ? null : toRow(row);
  }

  async create(
    market: MarketContext,
    { id, mailId, stateId, draft }: Parameters<MailTextAdminRepository['create']>[1],
    { at, by }: MailTextWrite,
  ) {
    const { count } = await this.texts(market).createMany({
      data: [
        {
          marketId: market.marketId,
          id,
          tenantId: market.tenantId,
          mailId,
          stateId,
          version: 1,
          draftParts: json(draft),
          draftBaseFingerprint: draft.baseFingerprint,
          createdAt: date(at),
          changedAt: date(at),
          changedByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  private async write(
    market: MarketContext,
    { id, version }: Pick<MailTextRow, 'id' | 'version'>,
    data: Prisma.NotificationsMailTextUpdateManyMutationInput,
    { at, by }: MailTextWrite,
  ) {
    const { count } = await this.texts(market).updateMany({
      where: { marketId: market.marketId, id, version },
      data: { ...data, version: version + 1, changedAt: date(at), changedByAccountId: by },
    });
    return count === 1;
  }

  setDraft(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    draft: StoredMailText | null,
    write: MailTextWrite,
  ) {
    return this.write(
      market,
      row,
      { draftParts: json(draft), draftBaseFingerprint: draft?.baseFingerprint ?? null },
      write,
    );
  }

  setPublished(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    published: StoredMailText | null,
    keepsDraft: boolean,
    write: MailTextWrite,
  ) {
    return this.write(
      market,
      row,
      {
        publishedParts: json(published),
        publishedBaseFingerprint: published?.baseFingerprint ?? null,
        revision: { increment: 1 },
        ...(keepsDraft ? {} : { draftParts: Prisma.DbNull, draftBaseFingerprint: null }),
      },
      write,
    );
  }

  async emptyPublished(market: MarketContext, { at, by }: MailTextWrite) {
    const { marketId } = market;
    const ids = await this.texts(market).findMany({
      where: { marketId },
      select: { id: true },
      // One order for everybody who locks several rows.
      orderBy: { id: 'asc' },
    });
    const emptied: MailTextInForce[] = [];
    for (const { id } of ids) {
      // Changes nothing, but locks the row whatever it holds: it waits for a publish under way, also the
      // first one of a mail, which a search for texts in force would not see.
      await this.texts(market).updateMany({
        where: { marketId, id },
        data: { version: { increment: 0 } },
      });
      const row = await this.findById(market, id as Id<'MailText'>);
      if (row === null || row.published === null) continue;
      if (await this.setPublished(market, row, null, true, { at, by })) {
        emptied.push({ ...row, version: row.version + 1, revision: row.revision + 1 });
      }
    }
    return emptied;
  }

  async addRevision(
    market: MarketContext,
    id: Id<'MailText'>,
    revision: Omit<MailTextRevision, 'changedAt' | 'changedBy'>,
    { at, by }: MailTextWrite,
  ) {
    await this.history(market).create({
      data: {
        marketId: market.marketId,
        mailTextId: id,
        revision: revision.revision,
        tenantId: market.tenantId,
        action: revision.action,
        parts: json(revision.text),
        baseFingerprint: revision.text?.baseFingerprint ?? null,
        changeKind: revision.changeKind,
        note: revision.note,
        changedAt: date(at),
        changedByAccountId: by,
      },
    });
  }

  async revision(market: MarketContext, id: Id<'MailText'>, revision: number) {
    const row = await this.history(market).findFirst({
      where: { marketId: market.marketId, mailTextId: id, revision },
    });
    return row === null ? null : toRevision(row);
  }

  async revisions(
    market: MarketContext,
    id: Id<'MailText'>,
    { before, limit }: { readonly before: number | null; readonly limit: number },
  ) {
    const rows = await this.history(market).findMany({
      where: {
        marketId: market.marketId,
        mailTextId: id,
        ...(before === null ? {} : { revision: { lt: before } }),
      },
      orderBy: { revision: 'desc' },
      take: limit,
    });
    return rows.map(toRevision);
  }

  async lastMeaningChange(
    market: MarketContext,
    id: Id<'MailText'>,
    upTo: number,
    baseFingerprint: string,
  ) {
    const row = await this.history(market).findFirst({
      where: {
        marketId: market.marketId,
        mailTextId: id,
        revision: { lte: upTo },
        OR: [
          { changeKind: 'meaning-changed' },
          // A reset has no base, and NULL is not "another" one.
          { baseFingerprint: { not: baseFingerprint } },
          { action: 'reset', revision: { lt: upTo } },
        ],
      },
      orderBy: { revision: 'desc' },
      select: { revision: true },
    });
    return row?.revision ?? 0;
  }

  async publishedSince(
    market: MarketContext,
    by: Id<'Account'>,
    since: Temporal.Instant,
    limit: number,
  ) {
    const rows = await this.history(market).findMany({
      where: {
        marketId: market.marketId,
        changedByAccountId: by,
        changedAt: { gt: date(since) },
        action: { not: 'all-reset' },
      },
      select: { changedAt: true },
      orderBy: { changedAt: 'desc' },
      take: limit,
    });
    return rows.map(({ changedAt }) => instant(changedAt));
  }
}
