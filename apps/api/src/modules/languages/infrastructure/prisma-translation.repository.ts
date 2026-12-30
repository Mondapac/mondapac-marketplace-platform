import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { areaOf } from '@mondapac/translation-kit';
import type { DraftDoubt } from '@mondapac/translation-kit';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  RawReadPort,
  RawReadRow,
} from '../../../platform/persistence/raw-reads/raw-read-port';
import type {
  AiDraftPart,
  AiDraftQuery,
  CatalogueChange,
  CatalogueKey,
  KeySyncState,
  RecordedRelease,
  ReviewedPageQuery,
  ReviewedText,
  StatusCounts,
  StoredText,
  TranslationChange,
  TranslationFilePart,
  TranslationFileQuery,
  TranslationFileRow,
  TranslationGroupQuery,
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRepository,
  TranslationRevision,
  TranslationRowQuery,
} from '../application/ports/translation.repository';
import {
  CATALOGUE_KINDS,
  keyFacts,
  TRANSLATION_LIST_STATUSES,
  type KeyFacts,
  type KeyKind,
  type FollowedMailText,
  type KeySyncPlan,
  type KeyState,
  type SyncKey,
  type TranslationListStatus,
  type TranslationStatus,
} from '../domain/translation';
import { isSensitivePanelKey } from '../domain/panel-sensitive';
import { surfaceOfKey, type LanguageSurface } from '../domain/surfaces';
import type {
  AiDraftMarks,
  TranslationGroup,
  TranslationKeyRow,
  TranslationViewCounts,
} from '../domain/translation-list';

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

/** The hash of a release row that only holds a sync under way: no manifest has it. */
const NO_HASH = '0'.repeat(12);

const KEY_COLUMNS = {
  key: true,
  kind: true,
  english: true,
  fingerprint: true,
  state: true,
  edited: true,
  codeEnglish: true,
  codeFingerprint: true,
} as const;

const keyOf = (row: {
  readonly key: string;
  readonly kind: string;
  readonly english: string;
  readonly fingerprint: string;
  readonly state: string;
  readonly edited: boolean;
  readonly codeEnglish: string | null;
  readonly codeFingerprint: string | null;
}): TranslationKeyRecord => ({
  key: row.key,
  kind: row.kind as KeyKind,
  english: row.english,
  fingerprint: row.fingerprint,
  state: row.state as KeyState,
  ...(row.edited
    ? {
        edit: {
          code:
            row.codeEnglish === null || row.codeFingerprint === null
              ? null
              : { english: row.codeEnglish, fingerprint: row.codeFingerprint },
        },
      }
    : {}),
});

/** The columns that say whether a key is edited, and what the code says meanwhile. */
const editData = ({ edit }: SyncKey) => ({
  edited: edit !== undefined,
  codeEnglish: edit?.code?.english ?? null,
  codeFingerprint: edit?.code?.fingerprint ?? null,
});

/** The longest key (its column and CHECK). */
const MAX_KEY_LENGTH = 200;

/** The most rows a list read skips or returns: what fits the statement's `int4`. */
const MAX_WHOLE = 2_000_000_000;
const whole = (value: number): string => {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('translations: page bounds');
  return String(Math.min(value, MAX_WHOLE));
};

/**
 * A text that no stored text can hold, for a value PostgreSQL cannot be sent: a search or an area
 * with a NUL character matches nothing, as it did when the list was compared in memory.
 */
const UNMATCHABLE = '\uffff\uffff\uffff';
const bindable = (value: string): string => (value.includes('\u0000') ? UNMATCHABLE : value);
/** The filter value of a statement: `''` is "not set", and an empty value matches nothing. */
const optional = (value: string | null): string =>
  value === null ? '' : value === '' ? UNMATCHABLE : bindable(value);
/** The pattern of "contains this text": `\\`, `%` and `_` are matched as typed. */
const containing = (search: string | null): string =>
  search === null ? '' : `%${bindable(search).replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

type TranslationGroupPageRow = RawReadRow<'languages.translation-groups'>;

/** The CHECK keeps codes only; the names are the translation kit's. */
const marksOf = (
  marks: { readonly doubts: readonly string[]; readonly note: string | null } | null,
): AiDraftMarks | null =>
  marks === null ? null : { doubts: marks.doubts as readonly DraftDoubt[], note: marks.note };

const groupOf = (row: NonNullable<TranslationGroupPageRow['group']>): TranslationGroup => {
  const status = row.status as TranslationListStatus;
  return {
    id: row.keys[0] as string,
    keys: row.keys.map((key, index) => ({ key, version: row.versions[index] as number })),
    kind: row.kind as KeyKind,
    areas: [...new Set(row.keys.map(areaOf))],
    english: row.english,
    status,
    text: row.text,
    sensitive: row.sensitive,
    uses: row.keys.length,
    updatedAtMs: row.updatedAt === null ? null : row.updatedAt.getTime(),
    mine: row.mine,
    approvableByYou: (status === 'needs-approval' && !row.mine) || row.aiDraft !== null,
    aiDraft: marksOf(row.aiDraft),
    aiWords: row.aiWords,
    needsHumanReview: row.needsHumanReview,
  };
};

/** The author columns of a row: a person's account, or the source of an AI draft. */
const authorData = ({
  authorAccountId,
  ai,
}: Pick<TranslationRecord, 'authorAccountId' | 'ai'>) => ({
  authorKind: ai === null ? 'person' : 'ai',
  authorAccountId,
  aiModel: ai?.model ?? null,
  aiRun: ai?.run ?? null,
  aiDoubts: [...(ai?.doubts ?? [])],
  aiNote: ai?.note ?? null,
});

interface Row {
  readonly id: string;
  readonly language: string;
  readonly key: string;
  readonly text: string;
  readonly status: string;
  readonly englishFingerprint: string;
  readonly sensitive: boolean;
  readonly version: number;
  readonly authorAccountId: string | null;
  readonly aiModel: string | null;
  readonly aiRun: string | null;
  readonly aiDoubts: readonly string[];
  readonly aiNote: string | null;
  readonly approvedByAccountId: string | null;
  readonly approvedByOrder: string | null;
  readonly needsHumanReview: boolean;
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
  authorAccountId: row.authorAccountId as Id<'Account'> | null,
  ai:
    row.aiModel === null || row.aiRun === null
      ? null
      : {
          model: row.aiModel,
          run: row.aiRun,
          doubts: row.aiDoubts as readonly DraftDoubt[],
          note: row.aiNote,
        },
  approvedByAccountId: row.approvedByAccountId as Id<'Account'> | null,
  // An account wins, and an order never stands behind a person's text: a node of an older release may have
  // left it there.
  approvedByOrder:
    row.aiModel === null || row.approvedByAccountId !== null ? null : row.approvedByOrder,
  needsHumanReview: row.needsHumanReview,
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

/** A first text of a key as it is stored. */
const rowData = (market: MarketContext, record: TranslationRecord) => ({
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
  ...authorData(record),
  approvedByAccountId: record.approvedByAccountId,
  approvedByOrder: record.approvedByOrder ?? null,
  needsHumanReview: record.needsHumanReview,
  createdAt: toDate(record.createdAt),
  updatedAt: toDate(record.updatedAt),
});

/**
 * {@link TranslationRepository} on the `languages` translation tables, scoped by `marketId` in
 * every `where`. A change names the version it expects, so a concurrent save touches no row; no
 * statement deletes a translation.
 */
export class PrismaTranslationRepository implements TranslationRepository {
  constructor(
    private readonly prisma: PrismaService,
    /** The module's raw read port: the two list statements (ADR-0030). */
    private readonly rawReads: RawReadPort,
  ) {}

  async lockKeySync(market: MarketContext): Promise<void> {
    await this.prisma.namedQuery(market, 'languages.lock-translation-sync', {});
  }

  async recordedRelease(market: MarketContext): Promise<RecordedRelease | null> {
    const row = await this.prisma.tx(market).languagesTranslationRelease.findFirst({
      where: { marketId: market.marketId },
      select: { release: true, manifestHash: true },
    });
    return row === null || row.manifestHash === NO_HASH
      ? null
      : { release: Number(row.release), hash: row.manifestHash };
  }

  async syncState(market: MarketContext): Promise<KeySyncState> {
    const row = await this.prisma.tx(market).languagesTranslationRelease.findFirst({
      where: { marketId: market.marketId },
      select: {
        release: true,
        manifestHash: true,
        syncingRelease: true,
        claimsRelease: true,
        olderSaves: true,
      },
    });
    if (row === null) return { recorded: null, syncing: null, claimsJudged: null, olderSaves: 0 };
    return {
      recorded:
        row.manifestHash === NO_HASH
          ? null
          : { release: Number(row.release), hash: row.manifestHash },
      syncing: row.syncingRelease === null ? null : Number(row.syncingRelease),
      claimsJudged: row.claimsRelease === null ? null : Number(row.claimsRelease),
      olderSaves: row.olderSaves,
    };
  }

  async startSync(market: MarketContext, release: number, at: Temporal.Instant): Promise<void> {
    const db = this.prisma.tx(market);
    const noted = await db.languagesTranslationRelease.updateMany({
      where: { marketId: market.marketId },
      data: { syncingRelease: BigInt(release) },
    });
    if (noted.count > 0) return;
    await db.languagesTranslationRelease.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        release: 0n,
        manifestHash: NO_HASH,
        syncedAt: toDate(at),
        syncingRelease: BigInt(release),
      },
    });
  }

  async recordRelease(
    market: MarketContext,
    release: RecordedRelease,
    at: Temporal.Instant,
  ): Promise<void> {
    // The row exists: `startSync` made it when the sync began.
    const recorded = await this.prisma.tx(market).languagesTranslationRelease.updateMany({
      where: { marketId: market.marketId },
      data: {
        release: BigInt(release.release),
        manifestHash: release.hash,
        syncedAt: toDate(at),
        syncingRelease: null,
      },
    });
    if (recorded.count !== 1) throw new Error('languages.record-release: no sync was started');
  }

  async recordClaimsJudged(
    market: MarketContext,
    release: number,
    olderSaves: number,
  ): Promise<boolean> {
    const recorded = await this.prisma.tx(market).languagesTranslationRelease.updateMany({
      where: { marketId: market.marketId, release: BigInt(release), olderSaves },
      data: { claimsRelease: BigInt(release) },
    });
    return recorded.count === 1;
  }

  async noteOlderSave(market: MarketContext, release: number): Promise<void> {
    const newer = { gt: BigInt(release) };
    await this.prisma.tx(market).languagesTranslationRelease.updateMany({
      where: { marketId: market.marketId, OR: [{ release: newer }, { syncingRelease: newer }] },
      data: { claimsRelease: null, olderSaves: { increment: 1 } },
    });
  }

  async reviewedPage(
    market: MarketContext,
    { language, kinds, after, limit }: ReviewedPageQuery,
  ): Promise<readonly StoredText[]> {
    const { marketId } = market;
    const from = after === null ? {} : { key: { gt: after } };
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId,
        language,
        status: 'reviewed',
        ...from,
        // The bound on both sides: the plan may start from either table.
        translationKey: { marketId, state: 'active', kind: { in: [...kinds] }, ...from },
      },
      include: { translationKey: { select: KEY_COLUMNS } },
      orderBy: { key: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({ key: keyOf(row.translationKey), row: recordOf(row) }));
  }

  async cataloguePage(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly CatalogueKey[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId, ...(after === null ? {} : { key: { gt: after } }) },
      select: { ...KEY_COLUMNS, area: true, claimWord: true },
      orderBy: { key: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({ ...keyOf(row), area: row.area, claimWord: row.claimWord }));
  }

  async catalogueKeys(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<readonly CatalogueKey[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId, key: { in: [...keys] } },
      select: { ...KEY_COLUMNS, area: true, claimWord: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => ({ ...keyOf(row), area: row.area, claimWord: row.claimWord }));
  }

  async storeFacts(
    market: MarketContext,
    facts: readonly (KeyFacts & { readonly key: string })[],
  ): Promise<void> {
    // One statement per distinct pair of facts: a batch holds few areas and three claim answers.
    const byFacts = new Map<string, { facts: KeyFacts; keys: string[] }>();
    for (const { key, area, claimWord } of facts) {
      const id = `${area}\u0000${String(claimWord)}`;
      const entry = byFacts.get(id) ?? { facts: { area, claimWord }, keys: [] };
      entry.keys.push(key);
      byFacts.set(id, entry);
    }
    for (const entry of byFacts.values()) {
      for (const part of chunks(entry.keys)) {
        await this.prisma.tx(market).languagesTranslationKey.updateMany({
          where: { marketId: market.marketId, key: { in: part } },
          data: { ...entry.facts },
        });
      }
    }
  }

  async activeKeyNames(market: MarketContext, kind: KeyKind): Promise<readonly string[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId, kind, state: 'active' },
      select: { key: true },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => row.key);
  }

  async keysWithPrefix(
    market: MarketContext,
    prefix: string,
  ): Promise<readonly TranslationKeyRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.findMany({
      where: { marketId: market.marketId, key: { startsWith: prefix } },
      select: KEY_COLUMNS,
      orderBy: { key: 'asc' },
    });
    return rows.map(keyOf);
  }

  applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    release: number,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]> {
    return this.applyPlan(market, plan, release, toDate(at));
  }

  async applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]> {
    // A page has no release: the sync's own time, in seconds, marks the keys it touched.
    return this.applyPlan(market, plan, Math.floor(at.epochMilliseconds / 1000), toDate(at));
  }

  /** Writes a plan's key and translation changes; answers the surfaces that lost a Reviewed text. */
  private async applyPlan(
    market: MarketContext,
    plan: KeySyncPlan,
    ordinal: number,
    when: Date,
  ): Promise<readonly CatalogueChange[]> {
    const db = this.prisma.tx(market);
    const release = BigInt(ordinal);
    const taken = new Map<string, CatalogueChange>();
    const take = (row: { readonly key: string; readonly language: string }): void => {
      const surface = surfaceOfKey(row.key);
      taken.set(`${row.language} ${surface}`, { language: row.language, surface });
    };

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
          firstRelease: release,
          lastRelease: release,
          updatedAt: when,
          ...keyFacts(entry.key, entry.english),
          ...editData(entry),
        })),
      });
    }

    // Every changed key gets its own English, one statement each; its translations, in every
    // language, move in one statement per part.
    for (const part of chunks(plan.changed)) {
      const fingerprints = new Map(part.map((entry) => [entry.key, entry.fingerprint]));
      for (const entry of part) {
        await db.languagesTranslationKey.updateMany({
          where: { marketId: market.marketId, key: entry.key },
          data: {
            english: entry.english,
            fingerprint: entry.fingerprint,
            lastRelease: release,
            updatedAt: when,
            ...keyFacts(entry.key, entry.english),
            ...editData(entry),
          },
        });
      }
      const live = await db.languagesTranslation.findMany({
        where: {
          marketId: market.marketId,
          key: { in: [...fingerprints.keys()] },
          status: { in: [...LIVE_STATUSES] },
        },
        select: { id: true, key: true, language: true, status: true, englishFingerprint: true },
      });
      // A text written for exactly the new English stays as it is.
      const stale = live.filter((row) => row.englishFingerprint !== fingerprints.get(row.key));
      for (const row of stale) if (row.status === 'reviewed') take(row);
      const moved = await this.notBeforeTexts(market, [...fingerprints.keys()], when);
      for (const ids of chunks(stale.map((row) => row.id))) {
        await db.languagesTranslation.updateMany({
          where: {
            marketId: market.marketId,
            id: { in: ids },
            status: { in: [...LIVE_STATUSES] },
          },
          data: { status: 'changed', updatedAt: moved, version: { increment: 1 } },
        });
      }
    }

    for (const part of chunks(plan.revived)) {
      for (const entry of part) {
        await db.languagesTranslationKey.updateMany({
          where: { marketId: market.marketId, key: entry.key },
          data: {
            english: entry.english,
            fingerprint: entry.fingerprint,
            state: 'active',
            lastRelease: release,
            updatedAt: when,
            ...keyFacts(entry.key, entry.english),
            ...editData(entry),
          },
        });
      }
      const keys = part.map((entry) => entry.key);
      const moved = await this.notBeforeTexts(market, keys, when);
      await db.languagesTranslation.updateMany({
        where: { marketId: market.marketId, key: { in: keys }, status: 'obsolete' },
        data: { status: 'changed', updatedAt: moved, version: { increment: 1 } },
      });
    }

    for (const part of chunks(plan.obsolete)) {
      // The key first: a save under way holds it, and its text is then read below.
      await db.languagesTranslationKey.updateMany({
        where: { marketId: market.marketId, key: { in: part } },
        data: {
          state: 'obsolete',
          lastRelease: release,
          updatedAt: when,
          edited: false,
          codeEnglish: null,
          codeFingerprint: null,
        },
      });
      const losing = await db.languagesTranslation.findMany({
        where: { marketId: market.marketId, key: { in: part }, status: 'reviewed' },
        select: { key: true, language: true },
      });
      for (const row of losing) take(row);
      const moved = await this.notBeforeTexts(market, part, when);
      await db.languagesTranslation.updateMany({
        where: {
          marketId: market.marketId,
          key: { in: part },
          status: { in: [...LIVE_STATUSES, 'changed'] },
        },
        data: { status: 'obsolete', updatedAt: moved, version: { increment: 1 } },
      });
    }

    for (const { key, english, fingerprint } of plan.codeMoved) {
      await db.languagesTranslationKey.updateMany({
        where: { marketId: market.marketId, key, edited: true },
        data: {
          codeEnglish: english,
          codeFingerprint: fingerprint,
          lastRelease: release,
          updatedAt: when,
        },
      });
    }

    return [...taken.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, change]) => change);
  }

  async followedMailText(market: MarketContext, mail: string): Promise<FollowedMailText | null> {
    return this.prisma.tx(market).languagesMailTextSync.findFirst({
      where: { marketId: market.marketId, mail },
      select: { revision: true, inForce: true },
    });
  }

  async recordMailText(
    market: MarketContext,
    mail: string,
    { revision, inForce }: FollowedMailText,
    at: Temporal.Instant,
  ): Promise<void> {
    const { marketId, tenantId } = market;
    const db = this.prisma.tx(market).languagesMailTextSync;
    const data = { revision, inForce, syncedAt: toDate(at) };
    // The caller holds the Market's sync lock: nobody inserts the row between the two statements.
    const noted = await db.updateMany({ where: { marketId, mail }, data });
    if (noted.count === 0) await db.create({ data: { marketId, tenantId, mail, ...data } });
  }

  async textsOfKeys(
    market: MarketContext,
    keys: readonly string[],
    languages: readonly string[],
  ): Promise<readonly TranslationRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        // The index starts with the language: without it the whole Market is read.
        language: { in: [...languages] },
        key: { in: [...keys] },
        status: { not: 'obsolete' },
      },
      orderBy: [{ key: 'asc' }, { language: 'asc' }],
    });
    return rows.map(recordOf);
  }

  async languagesWithTexts(
    market: MarketContext,
    prefix: string,
    languages: readonly string[],
  ): Promise<number> {
    if (languages.length === 0) return 0;
    const rows = await this.prisma.tx(market).languagesTranslation.groupBy({
      by: ['language'],
      where: {
        marketId: market.marketId,
        language: { in: [...languages] },
        key: { startsWith: prefix },
        status: { not: 'obsolete' },
        translationKey: { state: 'active' },
      },
    });
    return rows.length;
  }

  changedMailTexts(
    market: MarketContext,
    languages: readonly string[],
  ): Promise<readonly { readonly key: string; readonly language: string }[]> {
    return this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language: { in: [...languages] },
        status: 'changed',
        translationKey: { state: 'active', kind: 'email' },
      },
      select: { key: true, language: true },
    });
  }

  /**
   * The time to write on the texts of these keys, which this unit holds: `when`, or the time of the
   * newest text when one was saved after `when` was read (a text never changes before it was made).
   */
  private async notBeforeTexts(
    market: MarketContext,
    keys: readonly string[],
    when: Date,
  ): Promise<Date> {
    const { _max } = await this.prisma.tx(market).languagesTranslation.aggregate({
      where: { marketId: market.marketId, key: { in: [...keys] } },
      _max: { createdAt: true },
    });
    return _max.createdAt !== null && _max.createdAt > when ? _max.createdAt : when;
  }

  async findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null> {
    const row = await this.prisma.tx(market).languagesTranslationKey.findFirst({
      where: { marketId: market.marketId, key },
      select: KEY_COLUMNS,
    });
    return row === null ? null : keyOf(row);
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

  async listGroups(
    market: MarketContext,
    query: TranslationGroupQuery,
  ): Promise<{
    readonly counts: TranslationViewCounts;
    readonly groups: readonly TranslationGroup[];
  }> {
    const { selector } = query;
    const rows = await this.rawReads.rawRead(market, 'languages.translation-groups', {
      language: query.language,
      viewer: query.viewer,
      view: selector.view,
      area: optional(selector.area),
      kind: selector.kind ?? '',
      status: selector.status ?? '',
      claim: selector.claim ? 'yes' : '',
      placeholders: selector.placeholders ? 'yes' : '',
      doubt: selector.doubt ? 'yes' : '',
      unedited: selector.unedited ? 'yes' : '',
      search: containing(selector.q),
      ids: [],
      order: `${query.sort}:${query.direction}`,
      limit: whole(query.limit),
      offset: whole(query.offset),
      kinds: [...query.kinds],
    });
    // The statement always answers a row: the counts, with no group when the page is empty.
    const counts = (rows[0] as TranslationGroupPageRow).counts;
    return {
      counts: {
        'to-translate': counts.toTranslate,
        'needs-approval': counts.needsApproval,
        'english-changed': counts.englishChanged,
        all: counts.all,
        'my-edits': counts.myEdits,
        'human-review': counts.humanReview,
      },
      groups: rows.flatMap((row) => (row.group === null ? [] : [groupOf(row.group)])),
    };
  }

  async groupsByIds(
    market: MarketContext,
    query: {
      readonly language: string;
      readonly viewer: Id<'Account'>;
      readonly kinds: readonly KeyKind[];
      readonly ids: readonly string[];
    },
  ): Promise<readonly TranslationGroup[]> {
    const rows = await this.rawReads.rawRead(market, 'languages.translation-groups', {
      language: query.language,
      viewer: query.viewer,
      view: 'ids',
      area: '',
      kind: '',
      status: '',
      claim: '',
      placeholders: '',
      doubt: '',
      unedited: '',
      search: '',
      // A name longer than any key, or with a NUL, is no key of the list.
      ids: query.ids.map((id) => (id.length > MAX_KEY_LENGTH ? UNMATCHABLE : bindable(id))),
      order: 'area:asc',
      limit: whole(query.ids.length),
      offset: '0',
      kinds: [...query.kinds],
    });
    return rows.flatMap((row) => (row.group === null ? [] : [groupOf(row.group)]));
  }

  async listRows(
    market: MarketContext,
    query: TranslationRowQuery,
  ): Promise<{
    readonly rows: readonly TranslationKeyRow[];
    readonly total: number;
    readonly counts: StatusCounts;
  }> {
    const rows = await this.rawReads.rawRead(market, 'languages.translation-rows', {
      language: query.language,
      viewer: query.viewer,
      statuses: [
        ...new Set(query.statuses ?? TRANSLATION_LIST_STATUSES),
        ...(query.aiDrafts === true ? ['ai-draft'] : []),
      ],
      area: optional(query.area),
      mine: query.mine ? 'yes' : '',
      search: containing(query.search),
      order: query.sort,
      limit: whole(query.limit),
      offset: whole(query.offset),
      kinds: [...query.kinds],
    });
    const first = rows[0] as (typeof rows)[number];
    return {
      total: first.total,
      counts: {
        missing: first.missing,
        draft: first.draft,
        reviewed: first.reviewed,
        'needs-approval': first.needsApproval,
        changed: first.changed,
        obsolete: first.obsolete,
      },
      rows: rows.flatMap(({ key: row }) =>
        row === null
          ? []
          : [
              {
                key: row.key,
                kind: row.kind as KeyKind,
                area: areaOf(row.key),
                english: row.english,
                status: row.status as TranslationListStatus,
                text: row.text,
                sensitive: row.sensitive,
                version: row.version,
                updatedAtMs: row.updatedAt === null ? null : row.updatedAt.getTime(),
                mine: row.mine,
                approvableByYou:
                  (row.status === 'needs-approval' && !row.mine) || row.aiDraft !== null,
                aiDraft: marksOf(row.aiDraft),
                aiWords: row.aiWords,
                needsHumanReview: row.needsHumanReview,
              },
            ],
      ),
    };
  }

  async areas(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly string[]> {
    // Two reads: one with an OR would look up a translation for every key. Obsolete keys are few.
    const db = this.prisma.tx(market);
    const kind = { in: [...kinds] };
    const [active, obsolete] = await Promise.all([
      db.languagesTranslationKey.groupBy({
        by: ['area'],
        where: { marketId: market.marketId, kind, area: { not: null }, state: 'active' },
      }),
      db.languagesTranslationKey.groupBy({
        by: ['area'],
        where: {
          marketId: market.marketId,
          kind,
          area: { not: null },
          state: 'obsolete',
          translations: { some: { marketId: market.marketId, language } },
        },
      }),
    ]);
    const areas = [...active, ...obsolete].flatMap((row) => (row.area === null ? [] : [row.area]));
    return [...new Set(areas)].sort();
  }

  async coverage(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<{
    readonly activeKeys: number;
    readonly byLanguage: ReadonlyMap<string, ReadonlyMap<TranslationStatus, number>>;
  }> {
    const db = this.prisma.tx(market);
    const kind = { in: [...kinds] };
    const [activeKeys, rows] = await Promise.all([
      db.languagesTranslationKey.count({
        where: { marketId: market.marketId, state: 'active', kind },
      }),
      db.languagesTranslation.groupBy({
        by: ['language', 'status'],
        where: {
          marketId: market.marketId,
          status: { not: 'obsolete' },
          translationKey: { state: 'active', kind },
        },
        _count: { _all: true },
      }),
    ]);
    const byLanguage = new Map<string, Map<TranslationStatus, number>>();
    for (const row of rows) {
      const counts = byLanguage.get(row.language) ?? new Map<TranslationStatus, number>();
      counts.set(row.status as TranslationStatus, row._count._all);
      byLanguage.set(row.language, counts);
    }
    return { activeKeys, byLanguage };
  }

  async findMany(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<readonly TranslationRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: { marketId: market.marketId, language, key: { in: [...keys] } },
    });
    return rows.map(recordOf);
  }

  async earlierAiTexts(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    if (keys.length === 0) return new Map();
    const { marketId } = market;
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: { marketId, language, key: { in: [...keys] } },
      select: {
        key: true,
        revisions: { where: { marketId, changedByKind: 'ai' }, select: { text: true } },
      },
    });
    return new Map(rows.map((row) => [row.key, row.revisions.map(({ text }) => text)]));
  }

  async aiDraftParts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly AiDraftPart[]> {
    const { marketId } = market;
    const rows = await this.prisma.tx(market).languagesTranslationKey.groupBy({
      by: ['kind', 'area'],
      where: {
        marketId,
        kind: { in: [...kinds] },
        state: 'active',
        area: { not: null },
        translations: { some: { marketId, language, authorKind: 'ai', status: 'draft' } },
      },
      _count: { _all: true },
    });
    return rows.flatMap(({ kind, area, _count }) =>
      area === null ? [] : [{ kind: kind as KeyKind, area, texts: _count._all }],
    );
  }

  async aiDraftPage(market: MarketContext, query: AiDraftQuery) {
    const { language, kinds, area, after, limit } = query;
    if (area?.includes('\0') === true) return [];
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language,
        authorKind: 'ai',
        status: 'draft',
        ...(after === null ? {} : { key: { gt: after } }),
        translationKey: {
          kind: { in: [...kinds] },
          state: 'active',
          ...(area === null ? {} : { area }),
        },
      },
      include: { translationKey: { select: KEY_COLUMNS } },
      orderBy: { key: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({ key: keyOf(row.translationKey), row: recordOf(row) }));
  }

  async fileParts(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<readonly TranslationFilePart[]> {
    const rows = await this.prisma.tx(market).languagesTranslationKey.groupBy({
      by: ['kind', 'area'],
      where: { marketId: market.marketId, kind: { in: [...kinds] }, state: 'active' },
      _count: { _all: true },
    });
    return rows.map((row) => ({
      kind: row.kind as KeyKind,
      area: row.area,
      texts: row._count._all,
    }));
  }

  async fileRows(
    market: MarketContext,
    query: TranslationFileQuery,
  ): Promise<{ readonly rows: readonly TranslationFileRow[]; readonly total: number }> {
    const db = this.prisma.tx(market);
    const where = {
      marketId: market.marketId,
      state: 'active',
      kind: { in: [...query.kinds] },
      ...(query.area === null ? {} : { area: bindable(query.area) }),
      ...(query.humanReview
        ? {
            translations: {
              some: { marketId: market.marketId, language: query.language, needsHumanReview: true },
            },
          }
        : {}),
    };
    const [total, keys] = await Promise.all([
      db.languagesTranslationKey.count({ where }),
      db.languagesTranslationKey.findMany({
        where,
        select: {
          ...KEY_COLUMNS,
          translations: {
            where: { marketId: market.marketId, language: query.language },
            select: {
              text: true,
              status: true,
              version: true,
              authorKind: true,
              approvedByAccountId: true,
              approvedByOrder: true,
            },
          },
        },
        orderBy: { key: 'asc' },
        skip: query.offset,
        take: query.limit,
      }),
    ]);
    const rows = keys.map((row): TranslationFileRow => {
      const translation = row.translations[0];
      return {
        key: keyOf(row),
        translation:
          translation === undefined
            ? null
            : {
                text: translation.text,
                status: translation.status as TranslationStatus,
                aiDraft:
                  translation.authorKind === 'ai' &&
                  translation.approvedByAccountId === null &&
                  translation.approvedByOrder === null,
                version: translation.version,
              },
      };
    });
    return { rows, total };
  }

  async approvedCounts(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const part of chunks(keys)) {
      const rows = await this.prisma.tx(market).languagesTranslation.groupBy({
        by: ['language'],
        where: {
          marketId: market.marketId,
          key: { in: part },
          status: 'reviewed',
          OR: [
            { approvedByAccountId: { not: null } },
            { authorKind: 'ai', approvedByOrder: { not: null } },
          ],
        },
        _count: { _all: true },
      });
      for (const row of rows) {
        counts.set(row.language, (counts.get(row.language) ?? 0) + row._count._all);
      }
    }
    return counts;
  }

  async holdKey(market: MarketContext, key: string, fingerprint: string): Promise<boolean> {
    // The value is the one it has: the statement takes the row's lock, which a sync's change of
    // the English waits for, and checks the English again after any wait.
    const held = await this.prisma.tx(market).languagesTranslationKey.updateMany({
      where: { marketId: market.marketId, key, state: 'active', fingerprint },
      data: { fingerprint },
    });
    return held.count === 1;
  }

  async holdKeys(
    market: MarketContext,
    keys: readonly { readonly key: string; readonly fingerprint: string }[],
  ): Promise<ReadonlySet<string>> {
    const wanted = new Map(keys.map(({ key, fingerprint }) => [key, fingerprint]));
    const where = { marketId: market.marketId, key: { in: [...wanted.keys()] } };
    const db = this.prisma.tx(market);
    // As in `holdKey` the value is the one it has: the statement takes the locks, and only what is read
    // after any wait for them counts.
    await db.languagesTranslationKey.updateMany({
      where: { ...where, state: 'active' },
      data: { state: 'active' },
    });
    const rows = await db.languagesTranslationKey.findMany({
      where,
      select: { key: true, fingerprint: true, state: true },
    });
    return new Set(
      rows
        .filter((row) => row.state === 'active' && row.fingerprint === wanted.get(row.key))
        .map((row) => row.key),
    );
  }

  async insertSeeded(
    market: MarketContext,
    texts: readonly {
      readonly record: TranslationRecord;
      readonly revisions: readonly TranslationRevision[];
    }[],
  ): Promise<number> {
    if (texts.length === 0) return 0;
    const inserted = await this.prisma.tx(market).languagesTranslation.createManyAndReturn({
      data: texts.map(({ record }) => rowData(market, record)),
      skipDuplicates: true,
      select: { id: true },
    });
    const written = new Set(inserted.map(({ id }) => id));
    await this.appendRevisions(
      market,
      texts.flatMap(({ record, revisions }) => (written.has(record.id) ? revisions : [])),
    );
    return written.size;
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
      data: [rowData(market, record)],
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
        ...authorData(change),
        approvedByAccountId: change.approvedByAccountId,
        approvedByOrder: change.approvedByOrder ?? null,
        ...(change.needsHumanReview === undefined
          ? {}
          : { needsHumanReview: change.needsHumanReview }),
        version: change.expectedVersion + 1,
        updatedAt: toDate(change.at),
      },
    });
    if (updated.count !== 1) return false;
    await this.appendRevision(market, revision);
    return true;
  }

  async markHumanReviewed(
    market: MarketContext,
    id: Id<'Translation'>,
    expectedVersion: number,
  ): Promise<boolean> {
    // The version stays: the text is the same, so a file or a page that holds it is not out of date.
    const marked = await this.prisma.tx(market).languagesTranslation.updateMany({
      where: { marketId: market.marketId, id, version: expectedVersion, needsHumanReview: true },
      data: { needsHumanReview: false },
    });
    return marked.count === 1;
  }

  async humanReviewCounts(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<ReadonlyMap<string, number>> {
    const rows = await this.prisma.tx(market).languagesTranslation.groupBy({
      by: ['language'],
      where: {
        marketId: market.marketId,
        needsHumanReview: true,
        translationKey: { kind: { in: [...kinds] }, state: 'active' },
      },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.language, row._count._all]));
  }

  async reviewedTexts(
    market: MarketContext,
    language: string,
  ): Promise<ReadonlyMap<string, ReviewedText>> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      // Page texts are served with their page, and panel texts are private: neither is in the
      // site's catalogue.
      where: {
        marketId: market.marketId,
        language,
        status: 'reviewed',
        translationKey: { kind: { in: [...CATALOGUE_KINDS] } },
      },
      select: {
        key: true,
        text: true,
        englishFingerprint: true,
        translationKey: { select: { kind: true } },
      },
      orderBy: { key: 'asc' },
    });
    return new Map(
      rows.map(({ key, text, englishFingerprint, translationKey }) => [
        key,
        { kind: translationKey.kind as KeyKind, text, englishFingerprint },
      ]),
    );
  }

  async panelTexts(
    market: MarketContext,
    language: string,
    kind: 'admin' | 'seller',
    prefixes: readonly string[] | null,
  ): Promise<ReadonlyMap<string, string>> {
    if (prefixes?.length === 0) return new Map();
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language,
        status: 'reviewed',
        ...(prefixes === null
          ? {}
          : { OR: prefixes.map((prefix) => ({ key: { startsWith: prefix } })) }),
        translationKey: { kind, state: 'active' },
      },
      select: {
        key: true,
        text: true,
        authorKind: true,
        approvedByAccountId: true,
        approvedByOrder: true,
      },
      orderBy: { key: 'asc' },
    });
    // `startsWith` is a LIKE whose pattern characters are not escaped, and this list decides what is
    // public: a key counts only when it really begins with the prefix.
    const named = (key: string): boolean =>
      prefixes === null || prefixes.some((prefix) => key.startsWith(prefix));
    // A key that joined the sensitive list after its text was saved has no second person behind it.
    const checked = (row: (typeof rows)[number]): boolean =>
      row.approvedByAccountId !== null ||
      (row.authorKind === 'ai' && row.approvedByOrder !== null) ||
      !isSensitivePanelKey(row.key);
    return new Map(
      rows.filter((row) => named(row.key) && checked(row)).map((row) => [row.key, row.text]),
    );
  }

  async previewTexts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<ReadonlyMap<string, string>> {
    const rows = await this.prisma.tx(market).languagesTranslation.findMany({
      where: {
        marketId: market.marketId,
        language,
        status: { not: 'obsolete' },
        translationKey: { kind: { in: [...kinds] } },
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
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void> {
    const versions = this.versionsOf(market, language, surface);
    const row = await versions.find();
    if (row === null) {
      if ((await versions.start(toDate(at))) === 1) return;
    } else if (at.epochMilliseconds - row.bumpedAt.getTime() >= windowMs) {
      if ((await versions.bump(row.version, toDate(at))) === 1) return;
    }
    // Inside the window (or another change bumped first): the next read after the window moves it.
    await versions.markPending();
  }

  async settleVersion(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number> {
    const versions = this.versionsOf(market, language, surface);
    const row = await versions.find();
    if (row === null) return 0;
    if (!row.pending || at.epochMilliseconds - row.bumpedAt.getTime() < windowMs)
      return row.version;
    if ((await versions.bump(row.version, toDate(at), true)) === 1) return row.version + 1;
    return (await versions.find())?.version ?? row.version;
  }

  /**
   * The version row of one surface: the site's in `catalogue_versions`, a panel's in
   * `panel_catalogue_versions` (the release before the panels reads the first one by language alone).
   */
  private versionsOf(market: MarketContext, language: string, surface: LanguageSurface) {
    const db = this.prisma.tx(market);
    const { marketId, tenantId } = market;
    const first = (at: Date) => ({ version: 1, bumpedAt: at, pending: false });
    const next = (version: number, at: Date) => ({
      version: version + 1,
      bumpedAt: at,
      pending: false,
    });
    const seen = (version: number, pending?: true) =>
      pending === undefined ? { version } : { version, pending };
    if (surface === 'site') {
      const where = { marketId, language };
      const table = db.languagesCatalogueVersion;
      return {
        find: () => table.findFirst({ where }),
        start: async (at: Date) =>
          (
            await table.createMany({
              data: [{ ...where, tenantId, ...first(at) }],
              skipDuplicates: true,
            })
          ).count,
        bump: async (version: number, at: Date, pending?: true) =>
          (
            await table.updateMany({
              where: { ...where, ...seen(version, pending) },
              data: next(version, at),
            })
          ).count,
        markPending: () => table.updateMany({ where, data: { pending: true } }),
      };
    }
    const where = { marketId, language, surface };
    const table = db.languagesPanelCatalogueVersion;
    return {
      find: () => table.findFirst({ where }),
      start: async (at: Date) =>
        (
          await table.createMany({
            data: [{ ...where, tenantId, ...first(at) }],
            skipDuplicates: true,
          })
        ).count,
      bump: async (version: number, at: Date, pending?: true) =>
        (
          await table.updateMany({
            where: { ...where, ...seen(version, pending) },
            data: next(version, at),
          })
        ).count,
      markPending: () => table.updateMany({ where, data: { pending: true } }),
    };
  }

  private async appendRevision(
    market: MarketContext,
    revision: TranslationRevision,
  ): Promise<void> {
    await this.appendRevisions(market, [revision]);
  }

  private async appendRevisions(
    market: MarketContext,
    revisions: readonly TranslationRevision[],
  ): Promise<void> {
    await this.prisma.tx(market).languagesTranslationRevision.createMany({
      data: revisions.map((revision) => ({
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
        changedByKind:
          revision.action === 'rejudge' || revision.action === 'follow'
            ? 'system'
            : (revision.changedByOrder ?? null) !== null
              ? 'order'
              : revision.ai === null
                ? 'person'
                : 'ai',
        changedByAccountId: revision.changedBy,
        changedByOrder: revision.changedByOrder ?? null,
        aiModel: revision.ai?.model ?? null,
        aiRun: revision.ai?.run ?? null,
      })),
    });
  }
}
