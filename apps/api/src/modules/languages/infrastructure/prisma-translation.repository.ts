import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  RecordedRelease,
  TranslationChange,
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRepository,
  TranslationRevision,
} from '../application/ports/translation.repository';
import type { KeySyncPlan, KeyState, TranslationStatus } from '../domain/translation';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Keys per statement: `key IN (...)` lists are chunked so a statement stays small. */
const CHUNK = 500;
const chunks = <T>(items: readonly T[]): T[][] => {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
};

/** The statuses a sync takes away from buyers or sets to Changed. */
const LIVE_STATUSES: readonly TranslationStatus[] = ['draft', 'reviewed', 'needs-approval'];

interface Row {
  readonly id: string;
  readonly language: string;
  readonly key: string;
  readonly text: string;
  readonly status: string;
  readonly englishFingerprint: string;
  readonly sensitive: boolean;
  readonly version: number;
  readonly authorAccountId: string;
  readonly approvedByAccountId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const recordOf = (row: Row): TranslationRecord => ({
  id: row.id as Id<'Translation'>,
  language: row.language,
  key: row.key,
  text: row.text,
  status: row.status as TranslationStatus,
  englishFingerprint: row.englishFingerprint,
  sensitive: row.sensitive,
  version: row.version,
  authorAccountId: row.authorAccountId as Id<'Account'>,
  approvedByAccountId: row.approvedByAccountId as Id<'Account'> | null,
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

/**
 * {@link TranslationRepository} on the `languages` translation tables, scoped by `marketId` in
 * every `where`. A change names the version it expects, so a concurrent save touches no row; no
 * statement deletes a translation.
 */
export class PrismaTranslationRepository implements TranslationRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockKeySync(market: MarketContext): Promise<void> {
    await this.prisma.namedQuery(market, 'languages.lock-translation-sync', {});
  }

  async recordedRelease(market: MarketContext): Promise<RecordedRelease | null> {
    const row = await this.prisma.tx(market).languagesTranslationRelease.findFirst({
      where: { marketId: market.marketId },
      select: { release: true, manifestHash: true },
    });
    return row === null ? null : { release: Number(row.release), hash: row.manifestHash };
  }

  async keys(market: MarketContext): Promise<readonly TranslationKeyRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId },
      select: { key: true, kind: true, english: true, fingerprint: true, state: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => ({
      key: row.key,
      kind: row.kind as 'site' | 'email' | 'page',
      english: row.english,
      fingerprint: row.fingerprint,
      state: row.state as KeyState,
    }));
  }

  async keysWithPrefix(
    market: MarketContext,
    prefix: string,
  ): Promise<readonly TranslationKeyRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId, key: { startsWith: prefix } },
      select: { key: true, kind: true, english: true, fingerprint: true, state: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => ({
      key: row.key,
      kind: row.kind as 'site' | 'email' | 'page',
      english: row.english,
      fingerprint: row.fingerprint,
      state: row.state as KeyState,
    }));
  }

  async applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    release: RecordedRelease,
    at: Temporal.Instant,
  ): Promise<readonly string[]> {
    const db = this.prisma.tx(market);
    const when = toDate(at);
    const taken = await this.applyPlan(market, plan, release.release, when);
    const recorded = await db.languagesTranslationRelease.updateMany({
      where: { marketId: market.marketId },
      data: { release: BigInt(release.release), manifestHash: release.hash, syncedAt: when },
    });
    if (recorded.count === 0) {
      await db.languagesTranslationRelease.create({
        data: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          release: BigInt(release.release),
          manifestHash: release.hash,
          syncedAt: when,
        },
      });
    }
    return taken;
  }

  async applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly string[]> {
    // A page has no release: the sync's own time, in seconds, marks the keys it touched.
    return this.applyPlan(market, plan, Math.floor(at.epochMilliseconds / 1000), toDate(at));
  }

  /** Writes a plan's key and translation changes; answers the languages that lost a Reviewed text. */
  private async applyPlan(
    market: MarketContext,
    plan: KeySyncPlan,
    ordinal: number,
    when: Date,
  ): Promise<readonly string[]> {
    const db = this.prisma.tx(market);
    const release = { release: ordinal };
    const taken = new Set<string>();

    for (const part of chunks(plan.insert)) {
      await db.languagesTranslationKey.createMany({
        data: part.map((entry) => ({
          marketId: market.marketId,
          tenantId: market.tenantId,
          key: entry.key,
          kind: entry.kind,
          english: entry.english,
          fingerprint: entry.fingerprint,
          state: 'active',
          firstRelease: BigInt(release.release),
          lastRelease: BigInt(release.release),
          updatedAt: when,
        })),
      });
    }

    for (const entry of plan.changed) {
      const losing = await db.languagesTranslation.findMany({
        where: {
          marketId: market.marketId,
          key: entry.key,
          status: 'reviewed',
          englishFingerprint: { not: entry.fingerprint },
        },
        select: { language: true },
      });
      for (const row of losing) taken.add(row.language);
      await db.languagesTranslationKey.updateMany({
        where: { marketId: market.marketId, key: entry.key },
        data: {
          english: entry.english,
          fingerprint: entry.fingerprint,
          lastRelease: BigInt(release.release),
          updatedAt: when,
        },
      });
      await db.languagesTranslation.updateMany({
        where: {
          marketId: market.marketId,
          key: entry.key,
          status: { in: [...LIVE_STATUSES] },
          englishFingerprint: { not: entry.fingerprint },
        },
        data: { status: 'changed', updatedAt: when, version: { increment: 1 } },
      });
    }

    for (const entry of plan.revived) {
      await db.languagesTranslationKey.updateMany({
        where: { marketId: market.marketId, key: entry.key },
        data: {
          english: entry.english,
          fingerprint: entry.fingerprint,
          state: 'active',
          lastRelease: BigInt(release.release),
          updatedAt: when,
        },
      });
      await db.languagesTranslation.updateMany({
        where: { marketId: market.marketId, key: entry.key, status: 'obsolete' },
        data: { status: 'changed', updatedAt: when, version: { increment: 1 } },
      });
    }

    for (const part of chunks(plan.obsolete)) {
      const losing = await db.languagesTranslation.findMany({
        where: { marketId: market.marketId, key: { in: part }, status: 'reviewed' },
        select: { language: true },
      });
      for (const row of losing) taken.add(row.language);
      await db.languagesTranslationKey.updateMany({
        where: { marketId: market.marketId, key: { in: part } },
        data: { state: 'obsolete', lastRelease: BigInt(release.release), updatedAt: when },
      });
      await db.languagesTranslation.updateMany({
        where: {
          marketId: market.marketId,
          key: { in: part },
          status: { in: [...LIVE_STATUSES, 'changed'] },
        },
        data: { status: 'obsolete', updatedAt: when, version: { increment: 1 } },
      });
    }

    return [...taken].sort();
  }

  async findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null> {
    const row = await this.prisma.tx(market).languagesTranslationKey.findFirst({
      where: { marketId: market.marketId, key },
      select: { key: true, kind: true, english: true, fingerprint: true, state: true },
    });
    return row === null
      ? null
      : {
          key: row.key,
          kind: row.kind as 'site' | 'email' | 'page',
          english: row.english,
          fingerprint: row.fingerprint,
          state: row.state as KeyState,
        };
  }

  async find(
    market: MarketContext,
    language: string,
    key: string,
  ): Promise<TranslationRecord | null> {
    const row = await this.prisma.tx(market).languagesTranslation.findFirst({
      where: { marketId: market.marketId, language, key },
    });
    return row === null ? null : recordOf(row);
  }

  async ofLanguage(market: MarketContext, language: string): Promise<readonly TranslationRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: { marketId: market.marketId, language },
      orderBy: { key: 'asc' },
    });
    return rows.map(recordOf);
  }

  async insert(
    market: MarketContext,
    record: TranslationRecord,
    revision: TranslationRevision,
  ): Promise<boolean> {
    const db = this.prisma.tx(market);
    // ON CONFLICT DO NOTHING: a translator who saved the first text first wins, with no error
    // that would abort the unit.
    const inserted = await db.languagesTranslation.createMany({
      data: [
        {
          id: record.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          language: record.language,
          key: record.key,
          text: record.text,
          status: record.status,
          englishFingerprint: record.englishFingerprint,
          sensitive: record.sensitive,
          version: record.version,
          authorAccountId: record.authorAccountId,
          approvedByAccountId: record.approvedByAccountId,
          createdAt: toDate(record.createdAt),
          updatedAt: toDate(record.updatedAt),
        },
      ],
      skipDuplicates: true,
    });
    if (inserted.count !== 1) return false;
    await this.appendRevision(market, revision);
    return true;
  }

  async update(
    market: MarketContext,
    change: TranslationChange,
    revision: TranslationRevision,
  ): Promise<boolean> {
    const updated = await this.prisma.tx(market).languagesTranslation.updateMany({
      where: { marketId: market.marketId, id: change.id, version: change.expectedVersion },
      data: {
        text: change.text,
        status: change.status,
        englishFingerprint: change.englishFingerprint,
        sensitive: change.sensitive,
        authorAccountId: change.authorAccountId,
        approvedByAccountId: change.approvedByAccountId,
        version: change.expectedVersion + 1,
        updatedAt: toDate(change.at),
      },
    });
    if (updated.count !== 1) return false;
    await this.appendRevision(market, revision);
    return true;
  }

  async reviewedTexts(
    market: MarketContext,
    language: string,
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      // Page texts are served with their page, never in the site's catalogue.
      where: {
        marketId: market.marketId,
        language,
        status: 'reviewed',
        translationKey: { kind: { not: 'page' } },
      },
      select: { key: true, text: true },
      orderBy: { key: 'asc' },
    });
    return new Map(rows.map((row) => [row.key, row.text]));
  }

  async previewTexts(
    market: MarketContext,
    language: string,
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language,
        status: { not: 'obsolete' },
        translationKey: { kind: { not: 'page' } },
      },
      select: { key: true, text: true },
      orderBy: { key: 'asc' },
    });
    return new Map(rows.map((row) => [row.key, row.text]));
  }

  async pageTexts(
    market: MarketContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    if (prefixes.length === 0) return new Map();
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language,
        status: 'reviewed',
        OR: prefixes.map((prefix) => ({ key: { startsWith: prefix } })),
        translationKey: { kind: 'page', state: 'active' },
      },
      select: { key: true, text: true },
      orderBy: { key: 'asc' },
    });
    return new Map(rows.map((row) => [row.key, row.text]));
  }

  async reviewedPageKeys(
    market: MarketContext,
    languages: readonly string[],
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    if (languages.length === 0 || keys.length === 0) return new Map();
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language: { in: [...languages] },
        key: { in: [...keys] },
        status: 'reviewed',
        translationKey: { kind: 'page', state: 'active' },
      },
      select: { language: true, key: true },
      orderBy: [{ language: 'asc' }, { key: 'asc' }],
    });
    const found = new Map<string, string[]>();
    for (const row of rows) found.set(row.language, [...(found.get(row.language) ?? []), row.key]);
    return found;
  }

  async noteChange(
    market: MarketContext,
    language: string,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void> {
    const db = this.prisma.tx(market);
    const row = await db.languagesCatalogueVersion.findFirst({
      where: { marketId: market.marketId, language },
    });
    if (row === null) {
      const created = await db.languagesCatalogueVersion.createMany({
        data: [
          {
            marketId: market.marketId,
            tenantId: market.tenantId,
            language,
            version: 1,
            bumpedAt: toDate(at),
            pending: false,
          },
        ],
        skipDuplicates: true,
      });
      if (created.count === 1) return;
    } else if (at.epochMilliseconds - row.bumpedAt.getTime() >= windowMs) {
      const bumped = await db.languagesCatalogueVersion.updateMany({
        where: { marketId: market.marketId, language, version: row.version },
        data: { version: row.version + 1, bumpedAt: toDate(at), pending: false },
      });
      if (bumped.count === 1) return;
    }
    // Inside the window (or another change bumped first): the next read after the window moves it.
    await db.languagesCatalogueVersion.updateMany({
      where: { marketId: market.marketId, language },
      data: { pending: true },
    });
  }

  async settleVersion(
    market: MarketContext,
    language: string,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number> {
    const db = this.prisma.tx(market);
    const row = await db.languagesCatalogueVersion.findFirst({
      where: { marketId: market.marketId, language },
    });
    if (row === null) return 0;
    if (!row.pending || at.epochMilliseconds - row.bumpedAt.getTime() < windowMs)
      return row.version;
    const bumped = await db.languagesCatalogueVersion.updateMany({
      where: { marketId: market.marketId, language, version: row.version, pending: true },
      data: { version: row.version + 1, bumpedAt: toDate(at), pending: false },
    });
    if (bumped.count === 1) return row.version + 1;
    const again = await db.languagesCatalogueVersion.findFirst({
      where: { marketId: market.marketId, language },
    });
    return again?.version ?? row.version;
  }

  private async appendRevision(
    market: MarketContext,
    revision: TranslationRevision,
  ): Promise<void> {
    await this.prisma.tx(market).languagesTranslationRevision.create({
      data: {
        id: revision.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        translationId: revision.translationId,
        language: revision.language,
        key: revision.key,
        version: revision.version,
        action: revision.action,
        text: revision.text,
        status: revision.status,
        englishFingerprint: revision.englishFingerprint,
        changedAt: toDate(revision.changedAt),
        changedByAccountId: revision.changedBy,
      },
    });
  }
}
