import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  MailTextAdminRepository,
  MailTextWrite,
} from '../../src/modules/notifications/application/ports/mail-text-admin.repository';
import type {
  MailTextRevision,
  MailTextRow,
  StoredMailText,
} from '../../src/modules/notifications/domain/mail-text';

/**
 * The texts of the emails and their history in memory, as `notifications.mail_texts` and its revisions keep
 * them. PostgreSQL is covered by test/db/notifications-mail-text-editing.db-spec.ts.
 */
export class MemoryMailTexts implements MailTextAdminRepository {
  readonly rows = new Map<string, MailTextRow>();
  readonly history = new Map<string, MailTextRevision[]>();
  /** The next write finds that somebody else wrote first. */
  losesRace = false;

  private key = (market: MarketContext, id: string) => `${market.marketId}|${id}`;
  private lost() {
    const { losesRace } = this;
    this.losesRace = false;
    return losesRace;
  }

  all(market: MarketContext) {
    const mine = [...this.rows].filter(([key]) => key.startsWith(`${market.marketId}|`));
    return Promise.resolve(mine.map(([, row]) => row));
  }
  async find(market: MarketContext, mailId: string, stateId: string | null) {
    const rows = await this.all(market);
    return rows.find((row) => row.mailId === mailId && row.stateId === stateId) ?? null;
  }
  findById(market: MarketContext, id: Id<'MailText'>) {
    return Promise.resolve(this.rows.get(this.key(market, id)) ?? null);
  }
  create(
    market: MarketContext,
    { id, mailId, stateId, draft }: Parameters<MailTextAdminRepository['create']>[1],
    { at, by }: MailTextWrite,
  ) {
    if (this.lost()) return Promise.resolve(false);
    const row = { version: 1, revision: 0, published: null, changedAt: at, changedBy: by };
    this.rows.set(this.key(market, id), { id, mailId, stateId, draft, ...row });
    return Promise.resolve(true);
  }
  private write(
    market: MarketContext,
    { id, version }: Pick<MailTextRow, 'id' | 'version'>,
    change: Partial<MailTextRow>,
    { at, by }: MailTextWrite,
  ) {
    const row = this.rows.get(this.key(market, id));
    if (this.lost() || row === undefined || row.version !== version) return Promise.resolve(false);
    this.rows.set(this.key(market, id), {
      ...row,
      ...change,
      version: version + 1,
      changedAt: at,
      changedBy: by,
    });
    return Promise.resolve(true);
  }
  setDraft(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    draft: StoredMailText | null,
    write: MailTextWrite,
  ) {
    return this.write(market, row, { draft }, write);
  }
  async setPublished(
    market: MarketContext,
    row: Pick<MailTextRow, 'id' | 'version'>,
    published: StoredMailText | null,
    keepsDraft: boolean,
    write: MailTextWrite,
  ) {
    const revision = ((await this.findById(market, row.id))?.revision ?? 0) + 1;
    return this.write(
      market,
      row,
      { published, revision, ...(keepsDraft ? {} : { draft: null }) },
      write,
    );
  }
  async emptyPublished(market: MarketContext, write: MailTextWrite) {
    const emptied: MailTextRow[] = [];
    for (const row of await this.all(market)) {
      if (row.published === null) continue;
      await this.setPublished(market, row, null, true, write);
      emptied.push((await this.findById(market, row.id))!);
    }
    return emptied;
  }
  addRevision(
    market: MarketContext,
    id: Id<'MailText'>,
    revision: Omit<MailTextRevision, 'changedAt' | 'changedBy'>,
    { at, by }: MailTextWrite,
  ) {
    const kept = this.history.get(this.key(market, id)) ?? [];
    this.history.set(this.key(market, id), [
      { ...revision, changedAt: at, changedBy: by },
      ...kept,
    ]);
    return Promise.resolve();
  }
  async revision(market: MarketContext, id: Id<'MailText'>, revision: number) {
    const kept = await this.revisions(market, id, { before: null, limit: Infinity });
    return kept.find((item) => item.revision === revision) ?? null;
  }
  revisions(
    market: MarketContext,
    id: Id<'MailText'>,
    { before, limit }: { readonly before: number | null; readonly limit: number },
  ) {
    const kept = this.history.get(this.key(market, id)) ?? [];
    return Promise.resolve(
      kept.filter(({ revision }) => before === null || revision < before).slice(0, limit),
    );
  }
  lastMeaningChange(
    market: MarketContext,
    id: Id<'MailText'>,
    upTo: number,
    baseFingerprint: string,
  ) {
    const kept = this.history.get(this.key(market, id)) ?? [];
    const found = kept.find(
      ({ revision, changeKind, text, action }) =>
        revision <= upTo &&
        (changeKind === 'meaning-changed' ||
          (action === 'reset' && revision < upTo) ||
          (text !== null && text.baseFingerprint !== baseFingerprint)),
    );
    return Promise.resolve(found?.revision ?? 0);
  }
  publishedSince(market: MarketContext, by: Id<'Account'>, since: Temporal.Instant, limit: number) {
    const times = [...this.history]
      .filter(([key]) => key.startsWith(`${market.marketId}|`))
      .flatMap(([, kept]) => kept)
      .filter(({ action, changedBy }) => action !== 'all-reset' && changedBy === by)
      .map(({ changedAt }) => changedAt)
      .filter((at) => Temporal.Instant.compare(at, since) > 0)
      .sort((a, b) => Temporal.Instant.compare(b, a));
    return Promise.resolve(times.slice(0, limit));
  }
}
