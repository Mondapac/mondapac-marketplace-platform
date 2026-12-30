import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import { areaOf } from '@mondapac/translation-kit';
import {
  CATALOGUE_KINDS,
  isAiDraft,
  isApproved,
  isByOwnerOrder,
  isUnapprovedAi,
  KEY_KINDS,
  keyFacts,
  TRANSLATION_LIST_STATUSES,
  type KeyFacts,
  type KeyKind,
  type SyncKey,
  type FollowedMailText,
  type KeySyncPlan,
  type TranslationListStatus,
  type TranslationStatus,
} from '../../domain/translation';
import { isSensitivePanelKey } from '../../domain/panel-sensitive';
import type { TranslationKeyRow } from '../../domain/translation-list';
import { surfaceOfKey, type LanguageSurface } from '../../domain/surfaces';
import type {
  AiDraftPart,
  AiDraftQuery,
  CatalogueChange,
  CatalogueKey,
  KeySyncState,
  RecordedRelease,
  ReviewedPageQuery,
  ReviewedText,
  StoredText,
  TranslationChange,
  TranslationFilePart,
  TranslationFileQuery,
  TranslationGroupQuery,
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRepository,
  TranslationRevision,
  TranslationRowQuery,
} from '../ports/translation.repository';
import {
  countsOf,
  groupTranslationKeys,
  inView,
  matchesFilters,
  matchesRow,
  sortTranslationGroups,
  type ReferenceGroup,
} from './translation-list-reference';

interface Version {
  version: number;
  bumpedAt: number;
  pending: boolean;
}

const keyRowOf = ({ key, kind, english, fingerprint, edit }: SyncKey): TranslationKeyRecord => ({
  key,
  kind,
  english,
  fingerprint,
  state: 'active',
  ...(edit === undefined ? {} : { edit }),
});

/** In-memory {@link TranslationRepository}: one store per Market, the same rules as the SQL one. */
export class InMemoryTranslations implements TranslationRepository {
  readonly keyRows = new Map<string, Map<string, TranslationKeyRecord>>();
  readonly rows = new Map<string, Map<string, TranslationRecord>>();
  readonly revisions: TranslationRevision[] = [];
  readonly releases = new Map<string, RecordedRelease>();
  /** The release whose sync is under way, per Market. */
  readonly syncing = new Map<string, number>();
  /** The release whose claim words judged the texts, per Market. */
  readonly claimsJudged = new Map<string, number>();
  readonly olderSaves = new Map<string, number>();
  /** The stored facts of the keys, by Market and key. */
  readonly facts = new Map<string, KeyFacts>();
  readonly versions = new Map<string, Version>();
  /** The last revision of each mail's text that its keys follow, by Market and mail. */
  readonly followed = new Map<string, FollowedMailText>();
  /** How many times a sync took the lock (the in-memory store has no lock to wait on). */
  locks = 0;

  private keysOf(market: MarketContext): Map<string, TranslationKeyRecord> {
    const keys = this.keyRows.get(market.marketId) ?? new Map<string, TranslationKeyRecord>();
    this.keyRows.set(market.marketId, keys);
    return keys;
  }

  private rowsOf(market: MarketContext): Map<string, TranslationRecord> {
    const rows = this.rows.get(market.marketId) ?? new Map<string, TranslationRecord>();
    this.rows.set(market.marketId, rows);
    return rows;
  }

  lockKeySync(): Promise<void> {
    this.locks += 1;
    return Promise.resolve();
  }

  recordedRelease(market: MarketContext): Promise<RecordedRelease | null> {
    return Promise.resolve(this.releases.get(market.marketId) ?? null);
  }

  keys(
    market: MarketContext,
    kinds: readonly KeyKind[] = KEY_KINDS,
  ): Promise<readonly TranslationKeyRecord[]> {
    return Promise.resolve(
      [...this.keysOf(market).values()]
        .filter((entry) => kinds.includes(entry.kind))
        .sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  }

  async activeKeyNames(market: MarketContext, kind: KeyKind): Promise<readonly string[]> {
    return (await this.keys(market, [kind]))
      .filter((entry) => entry.state === 'active')
      .map((entry) => entry.key);
  }

  keysWithPrefix(market: MarketContext, prefix: string): Promise<readonly TranslationKeyRecord[]> {
    return Promise.resolve(
      [...this.keysOf(market).values()]
        .filter((entry) => entry.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  }

  syncState(market: MarketContext): Promise<KeySyncState> {
    return Promise.resolve({
      recorded: this.releases.get(market.marketId) ?? null,
      syncing: this.syncing.get(market.marketId) ?? null,
      claimsJudged: this.claimsJudged.get(market.marketId) ?? null,
      olderSaves: this.olderSaves.get(market.marketId) ?? 0,
    });
  }

  startSync(market: MarketContext, release: number): Promise<void> {
    this.syncing.set(market.marketId, release);
    return Promise.resolve();
  }

  recordRelease(market: MarketContext, release: RecordedRelease): Promise<void> {
    this.releases.set(market.marketId, release);
    this.syncing.delete(market.marketId);
    return Promise.resolve();
  }

  recordClaimsJudged(market: MarketContext, release: number, olderSaves: number): Promise<boolean> {
    if ((this.olderSaves.get(market.marketId) ?? 0) !== olderSaves) return Promise.resolve(false);
    this.claimsJudged.set(market.marketId, release);
    return Promise.resolve(true);
  }

  noteOlderSave({ marketId }: MarketContext, release: number): Promise<void> {
    const newest = Math.max(
      this.releases.get(marketId)?.release ?? 0,
      this.syncing.get(marketId) ?? 0,
    );
    if (newest > release) {
      this.claimsJudged.delete(marketId);
      this.olderSaves.set(marketId, (this.olderSaves.get(marketId) ?? 0) + 1);
    }
    return Promise.resolve();
  }

  async reviewedPage(
    market: MarketContext,
    { language, kinds, after, limit }: ReviewedPageQuery,
  ): Promise<readonly StoredText[]> {
    const rows = new Map((await this.ofLanguage(market, language)).map((row) => [row.key, row]));
    return (await this.keys(market, kinds))
      .flatMap((key) => {
        const row = rows.get(key.key);
        const wanted = key.state === 'active' && (after === null || key.key > after);
        return wanted && row?.status === 'reviewed' ? [{ key, row }] : [];
      })
      .slice(0, limit);
  }

  async cataloguePage(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly CatalogueKey[]> {
    const keys = (await this.keys(market)).filter((entry) => after === null || entry.key > after);
    return keys.slice(0, limit).map((entry) => this.withFacts(market, entry));
  }

  async catalogueKeys(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<readonly CatalogueKey[]> {
    return (await this.keys(market))
      .filter((entry) => keys.includes(entry.key))
      .map((entry) => this.withFacts(market, entry));
  }

  private withFacts(market: MarketContext, entry: TranslationKeyRecord): CatalogueKey {
    const facts = this.facts.get(`${market.marketId}\u0000${entry.key}`);
    return { ...entry, area: facts?.area ?? null, claimWord: facts?.claimWord ?? null };
  }

  storeFacts(
    market: MarketContext,
    facts: readonly (KeyFacts & { readonly key: string })[],
  ): Promise<void> {
    for (const { key, area, claimWord } of facts) {
      this.facts.set(`${market.marketId}\u0000${key}`, { area, claimWord });
    }
    return Promise.resolve();
  }

  applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    _release: number,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]> {
    return Promise.resolve(this.applyPlan(market, plan, at));
  }

  applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly CatalogueChange[]> {
    return Promise.resolve(this.applyPlan(market, plan, at));
  }

  private applyPlan(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): CatalogueChange[] {
    const keys = this.keysOf(market);
    const rows = this.rowsOf(market);
    const taken = new Map<string, CatalogueChange>();
    for (const entry of [...plan.insert, ...plan.changed, ...plan.revived]) {
      this.facts.set(`${market.marketId}\u0000${entry.key}`, keyFacts(entry.key, entry.english));
    }
    const move = (
      key: string,
      from: readonly string[],
      to: 'changed' | 'obsolete',
      unlessFingerprint?: string,
    ): void => {
      for (const [id, row] of rows) {
        if (row.key !== key || !from.includes(row.status)) continue;
        if (unlessFingerprint !== undefined && row.englishFingerprint === unlessFingerprint)
          continue;
        if (row.status === 'reviewed') {
          const surface = surfaceOfKey(row.key);
          taken.set(`${row.language} ${surface}`, { language: row.language, surface });
        }
        rows.set(id, { ...row, status: to, version: row.version + 1, updatedAt: at });
      }
    };
    for (const entry of plan.insert) {
      keys.set(entry.key, keyRowOf(entry));
    }
    for (const entry of plan.changed) {
      keys.set(entry.key, keyRowOf(entry));
      move(entry.key, ['draft', 'reviewed', 'needs-approval'], 'changed', entry.fingerprint);
    }
    for (const entry of plan.revived) {
      keys.set(entry.key, keyRowOf(entry));
      move(entry.key, ['obsolete'], 'changed');
    }
    for (const key of plan.obsolete) {
      const current = keys.get(key);
      if (current !== undefined) {
        const { kind, english, fingerprint } = current;
        keys.set(key, { key, kind, english, fingerprint, state: 'obsolete' });
      }
      move(key, ['draft', 'reviewed', 'needs-approval', 'changed'], 'obsolete');
    }
    for (const { key, english, fingerprint } of plan.codeMoved) {
      const current = keys.get(key);
      if (current?.edit !== undefined) {
        keys.set(key, { ...current, edit: { code: { english, fingerprint } } });
      }
    }
    return [...taken.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, change]) => change);
  }

  followedMailText(market: MarketContext, mail: string): Promise<FollowedMailText | null> {
    return Promise.resolve(this.followed.get(`${market.marketId}\u0000${mail}`) ?? null);
  }

  recordMailText(market: MarketContext, mail: string, followed: FollowedMailText): Promise<void> {
    this.followed.set(`${market.marketId}\u0000${mail}`, followed);
    return Promise.resolve();
  }

  textsOfKeys(
    market: MarketContext,
    keys: readonly string[],
    languages: readonly string[],
  ): Promise<readonly TranslationRecord[]> {
    return Promise.resolve(
      [...this.rowsOf(market).values()].filter(
        (row) =>
          keys.includes(row.key) && languages.includes(row.language) && row.status !== 'obsolete',
      ),
    );
  }

  languagesWithTexts(
    market: MarketContext,
    prefix: string,
    languages: readonly string[],
  ): Promise<number> {
    const keys = this.keysOf(market);
    const found = [...this.rowsOf(market).values()].filter(
      (row) =>
        row.key.startsWith(prefix) &&
        row.status !== 'obsolete' &&
        languages.includes(row.language) &&
        keys.get(row.key)?.state === 'active',
    );
    return Promise.resolve(new Set(found.map((row) => row.language)).size);
  }

  changedMailTexts(
    market: MarketContext,
    languages: readonly string[],
  ): Promise<readonly { readonly key: string; readonly language: string }[]> {
    const keys = this.keysOf(market);
    return Promise.resolve(
      [...this.rowsOf(market).values()]
        .filter((row) => {
          const key = keys.get(row.key);
          return (
            row.status === 'changed' &&
            languages.includes(row.language) &&
            key?.state === 'active' &&
            key.kind === 'email'
          );
        })
        .map(({ key, language }) => ({ key, language })),
    );
  }

  findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null> {
    return Promise.resolve(this.keysOf(market).get(key) ?? null);
  }

  find(market: MarketContext, language: string, key: string): Promise<TranslationRecord | null> {
    return Promise.resolve(this.rowsOf(market).get(`${language}\u0000${key}`) ?? null);
  }

  /** The keys of the list with the language's translation or none, as the SQL statements join them. */
  private async listed(
    market: MarketContext,
    language: string,
    viewer: Id<'Account'>,
    kinds: readonly KeyKind[],
  ): Promise<readonly TranslationKeyRow[]> {
    const rows = new Map((await this.ofLanguage(market, language)).map((row) => [row.key, row]));
    return (await this.keys(market, kinds)).flatMap((key) => {
      const row = rows.get(key.key);
      if (key.state !== 'active' && row === undefined) return [];
      const mine = row !== undefined && row.authorAccountId === viewer;
      return [
        {
          key: key.key,
          kind: key.kind,
          area: areaOf(key.key),
          english: key.english,
          status: row?.status ?? 'missing',
          text: row?.text ?? null,
          sensitive: row?.sensitive ?? false,
          version: row?.version ?? 0,
          updatedAtMs: row?.updatedAt.epochMilliseconds ?? null,
          mine,
          approvableByYou:
            (row?.status === 'needs-approval' && !mine) || (row !== undefined && isAiDraft(row)),
          aiDraft:
            row !== undefined && row.ai !== null && isAiDraft(row)
              ? { doubts: row.ai.doubts, note: row.ai.note }
              : null,
          aiWords: row !== undefined && row.ai !== null && row.status === 'reviewed',
          needsHumanReview: row?.needsHumanReview ?? false,
        },
      ];
    });
  }

  async listGroups(market: MarketContext, query: TranslationGroupQuery) {
    const { selector } = query;
    const kept = groupTranslationKeys(
      await this.listed(market, query.language, query.viewer, query.kinds),
    ).filter((group) => matchesFilters(group, selector));
    const page: readonly ReferenceGroup[] = sortTranslationGroups(
      kept.filter((group) => inView(group, selector.view)),
      query.sort,
      query.direction,
    ).slice(query.offset, query.offset + query.limit);
    return { counts: countsOf(kept), groups: page };
  }

  async groupsByIds(
    market: MarketContext,
    query: {
      readonly language: string;
      readonly viewer: Id<'Account'>;
      readonly kinds: readonly KeyKind[];
      readonly ids: readonly string[];
    },
  ) {
    return groupTranslationKeys(
      await this.listed(market, query.language, query.viewer, query.kinds),
    ).filter((group) => query.ids.includes(group.id));
  }

  async listRows(market: MarketContext, query: TranslationRowQuery) {
    const all = await this.listed(market, query.language, query.viewer, query.kinds);
    const kept = all.filter((row) => matchesRow(row, query));
    if (query.sort === 'updated') {
      kept.sort((a, b) => (b.updatedAtMs ?? 0) - (a.updatedAtMs ?? 0) || (a.key < b.key ? -1 : 1));
    }
    return {
      rows: kept.slice(query.offset, query.offset + query.limit),
      total: kept.length,
      counts: Object.fromEntries(
        TRANSLATION_LIST_STATUSES.map((status) => [
          status,
          all.filter((row) => row.status === status).length,
        ]),
      ) as Record<TranslationListStatus, number>,
    };
  }

  async areas(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly string[]> {
    const rows = await this.listed(market, language, '' as Id<'Account'>, kinds);
    return [...new Set(rows.map((row) => row.area))].sort();
  }

  async coverage(market: MarketContext, kinds: readonly KeyKind[] = KEY_KINDS) {
    const active = new Set(
      (await this.keys(market, kinds))
        .filter((key) => key.state === 'active')
        .map((key) => key.key),
    );
    const byLanguage = new Map<string, Map<TranslationStatus, number>>();
    for (const row of this.rowsOf(market).values()) {
      if (!active.has(row.key) || row.status === 'obsolete') continue;
      const counts = byLanguage.get(row.language) ?? new Map<TranslationStatus, number>();
      counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      byLanguage.set(row.language, counts);
    }
    return { activeKeys: active.size, byLanguage };
  }

  async findMany(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<readonly TranslationRecord[]> {
    return (await this.ofLanguage(market, language)).filter((row) => keys.includes(row.key));
  }

  async earlierAiTexts(
    market: MarketContext,
    language: string,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const rows = await this.findMany(market, language, keys);
    return new Map(
      rows.map((row) => [
        row.key,
        this.revisions
          .filter((revision) => revision.translationId === row.id && revision.ai !== null)
          .map(({ text }) => text),
      ]),
    );
  }

  async aiDraftParts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<readonly AiDraftPart[]> {
    const parts = new Map<string, AiDraftPart>();
    for (const { key } of await this.aiDrafts(market, language, kinds)) {
      const { area } = this.withFacts(market, key);
      if (area === null) continue;
      const id = `${key.kind}:${area}`;
      parts.set(id, { kind: key.kind, area, texts: (parts.get(id)?.texts ?? 0) + 1 });
    }
    return [...parts.values()];
  }

  async aiDraftPage(market: MarketContext, query: AiDraftQuery) {
    const { language, kinds, area, after, limit } = query;
    return (await this.aiDrafts(market, language, kinds))
      .filter(({ key }) => after === null || key.key > after)
      .filter(({ key }) => area === null || this.withFacts(market, key).area === area)
      .slice(0, limit);
  }

  /** The active keys with an AI draft, in key order. */
  private async aiDrafts(market: MarketContext, language: string, kinds: readonly KeyKind[]) {
    const rows = new Map((await this.ofLanguage(market, language)).map((row) => [row.key, row]));
    return (await this.keys(market, kinds)).flatMap((key) => {
      const row = rows.get(key.key);
      return key.state === 'active' && row !== undefined && isAiDraft(row) ? [{ key, row }] : [];
    });
  }

  async fileParts(
    market: MarketContext,
    kinds: readonly KeyKind[],
  ): Promise<readonly TranslationFilePart[]> {
    const parts = new Map<string, TranslationFilePart>();
    for (const key of await this.keys(market, kinds)) {
      if (key.state !== 'active') continue;
      const { area } = this.withFacts(market, key);
      const id = `${key.kind}\u0000${String(area)}`;
      parts.set(id, { kind: key.kind, area, texts: (parts.get(id)?.texts ?? 0) + 1 });
    }
    return [...parts.values()];
  }

  async fileRows(market: MarketContext, query: TranslationFileQuery) {
    const kept = (await this.keys(market)).filter(
      (key) =>
        key.state === 'active' &&
        query.kinds.includes(key.kind) &&
        (query.area === null || this.withFacts(market, key).area === query.area) &&
        (!query.humanReview ||
          this.rowsOf(market).get(`${query.language}\u0000${key.key}`)?.needsHumanReview === true),
    );
    const rows = await Promise.all(
      kept.slice(query.offset, query.offset + query.limit).map(async (key) => ({
        key,
        translation: await this.find(market, query.language, key.key).then((row) =>
          row === null
            ? null
            : {
                text: row.text,
                status: row.status,
                aiDraft: isUnapprovedAi(row) && !isByOwnerOrder(row),
                version: row.version,
              },
        ),
      })),
    );
    return { rows, total: kept.length };
  }

  approvedCounts(
    market: MarketContext,
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, number>> {
    const counts = new Map<string, number>();
    for (const row of this.rowsOf(market).values()) {
      if (!keys.includes(row.key) || row.status !== 'reviewed') continue;
      if (!isApproved(row)) continue;
      counts.set(row.language, (counts.get(row.language) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }

  ofLanguage(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[] = KEY_KINDS,
  ): Promise<readonly TranslationRecord[]> {
    return Promise.resolve(
      [...this.rowsOf(market).values()].filter(
        (r) => r.language === language && this.isOfKind(market, r.key, kinds),
      ),
    );
  }

  holdKey(market: MarketContext, key: string, fingerprint: string): Promise<boolean> {
    const held = this.keysOf(market).get(key);
    return Promise.resolve(held?.state === 'active' && held.fingerprint === fingerprint);
  }

  async holdKeys(
    market: MarketContext,
    keys: readonly { readonly key: string; readonly fingerprint: string }[],
  ): Promise<ReadonlySet<string>> {
    const held = new Set<string>();
    for (const { key, fingerprint } of keys) {
      if (await this.holdKey(market, key, fingerprint)) held.add(key);
    }
    return held;
  }

  async insertSeeded(
    market: MarketContext,
    texts: readonly {
      readonly record: TranslationRecord;
      readonly revisions: readonly TranslationRevision[];
    }[],
  ): Promise<number> {
    let written = 0;
    for (const { record, revisions } of texts) {
      const [first, ...rest] = revisions as [TranslationRevision];
      if (!(await this.insert(market, record, first))) continue;
      this.revisions.push(...rest);
      written += 1;
    }
    return written;
  }

  insert(
    market: MarketContext,
    record: TranslationRecord,
    revision: TranslationRevision,
  ): Promise<boolean> {
    const rows = this.rowsOf(market);
    const id = `${record.language}\u0000${record.key}`;
    if (rows.has(id)) return Promise.resolve(false);
    rows.set(id, record);
    this.revisions.push(revision);
    return Promise.resolve(true);
  }

  update(
    market: MarketContext,
    change: TranslationChange,
    revision: TranslationRevision,
  ): Promise<boolean> {
    const rows = this.rowsOf(market);
    for (const [id, row] of rows) {
      if (row.id !== change.id || row.version !== change.expectedVersion) continue;
      rows.set(id, {
        ...row,
        text: change.text,
        status: change.status,
        englishFingerprint: change.englishFingerprint,
        sensitive: change.sensitive,
        authorAccountId: change.authorAccountId,
        needsHumanReview: change.needsHumanReview ?? row.needsHumanReview,
        ai: change.ai,
        approvedByAccountId: change.approvedByAccountId,
        approvedByOrder: change.approvedByOrder ?? null,
        version: change.expectedVersion + 1,
        updatedAt: change.at,
      });
      this.revisions.push(revision);
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }

  private isOfKind(market: MarketContext, key: string, kinds: readonly KeyKind[]): boolean {
    const kind = this.keysOf(market).get(key)?.kind;
    return kind !== undefined && kinds.includes(kind);
  }

  markHumanReviewed(market: MarketContext, id: Id<'Translation'>, expectedVersion: number) {
    const rows = this.rowsOf(market);
    for (const [name, row] of rows) {
      if (row.id !== id || row.version !== expectedVersion || !row.needsHumanReview) continue;
      rows.set(name, { ...row, needsHumanReview: false });
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }

  humanReviewCounts(market: MarketContext, kinds: readonly KeyKind[]) {
    const counts = new Map<string, number>();
    for (const row of this.rowsOf(market).values()) {
      const key = this.keysOf(market).get(row.key);
      if (!row.needsHumanReview || key?.state !== 'active' || !kinds.includes(key.kind)) continue;
      counts.set(row.language, (counts.get(row.language) ?? 0) + 1);
    }
    return Promise.resolve(counts);
  }

  reviewedTexts(
    market: MarketContext,
    language: string,
  ): Promise<ReadonlyMap<string, ReviewedText>> {
    const keys = this.keysOf(market);
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter(
            (r) =>
              r.language === language &&
              r.status === 'reviewed' &&
              this.isOfKind(market, r.key, CATALOGUE_KINDS),
          )
          .map(({ key, text, englishFingerprint }) => [
            key,
            { kind: keys.get(key)!.kind, text, englishFingerprint },
          ]),
      ),
    );
  }

  panelTexts(
    market: MarketContext,
    language: string,
    kind: 'admin' | 'seller',
    prefixes: readonly string[] | null,
  ): Promise<ReadonlyMap<string, string>> {
    const keys = this.keysOf(market);
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter(
            (r) =>
              r.language === language &&
              r.status === 'reviewed' &&
              keys.get(r.key)?.kind === kind &&
              keys.get(r.key)?.state === 'active' &&
              (isApproved(r) || !isSensitivePanelKey(r.key)) &&
              (prefixes === null || prefixes.some((prefix) => r.key.startsWith(prefix))),
          )
          .map((r) => [r.key, r.text]),
      ),
    );
  }

  previewTexts(
    market: MarketContext,
    language: string,
    kinds: readonly KeyKind[],
  ): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter(
            (r) =>
              r.language === language &&
              r.status !== 'obsolete' &&
              this.isOfKind(market, r.key, kinds),
          )
          .map((r) => [r.key, r.text]),
      ),
    );
  }

  pageTexts(
    market: MarketContext,
    language: string,
    prefixes: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const keys = this.keysOf(market);
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter((r) => {
            const key = keys.get(r.key);
            return (
              r.language === language &&
              r.status === 'reviewed' &&
              prefixes.some((prefix) => r.key.startsWith(prefix)) &&
              key?.kind === 'page' &&
              key.state === 'active'
            );
          })
          .map((r) => [r.key, r.text]),
      ),
    );
  }

  reviewedPageKeys(
    market: MarketContext,
    languages: readonly string[],
    keys: readonly string[],
  ): Promise<ReadonlyMap<string, readonly string[]>> {
    const known = this.keysOf(market);
    const found = new Map<string, string[]>();
    for (const row of this.rowsOf(market).values()) {
      const key = known.get(row.key);
      if (row.status !== 'reviewed' || key?.kind !== 'page' || key.state !== 'active') continue;
      if (!languages.includes(row.language) || !keys.includes(row.key)) continue;
      found.set(row.language, [...(found.get(row.language) ?? []), row.key]);
    }
    return Promise.resolve(found);
  }

  noteChange(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void> {
    const id = `${market.marketId}\u0000${language}\u0000${surface}`;
    const row = this.versions.get(id);
    if (row === undefined) {
      this.versions.set(id, { version: 1, bumpedAt: at.epochMilliseconds, pending: false });
    } else if (at.epochMilliseconds - row.bumpedAt >= windowMs) {
      this.versions.set(id, {
        version: row.version + 1,
        bumpedAt: at.epochMilliseconds,
        pending: false,
      });
    } else {
      row.pending = true;
    }
    return Promise.resolve();
  }

  settleVersion(
    market: MarketContext,
    language: string,
    surface: LanguageSurface,
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number> {
    const id = `${market.marketId}\u0000${language}\u0000${surface}`;
    const row = this.versions.get(id);
    if (row === undefined) return Promise.resolve(0);
    if (row.pending && at.epochMilliseconds - row.bumpedAt >= windowMs) {
      this.versions.set(id, {
        version: row.version + 1,
        bumpedAt: at.epochMilliseconds,
        pending: false,
      });
      return Promise.resolve(row.version + 1);
    }
    return Promise.resolve(row.version);
  }
}
