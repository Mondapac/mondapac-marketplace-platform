import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { KeySyncPlan } from '../../domain/translation';
import type {
  RecordedRelease,
  TranslationChange,
  TranslationKeyRecord,
  TranslationRecord,
  TranslationRepository,
  TranslationRevision,
} from '../ports/translation.repository';

interface Version {
  version: number;
  bumpedAt: number;
  pending: boolean;
}

/** In-memory {@link TranslationRepository}: one store per Market, the same rules as the SQL one. */
export class InMemoryTranslations implements TranslationRepository {
  readonly keyRows = new Map<string, Map<string, TranslationKeyRecord>>();
  readonly rows = new Map<string, Map<string, TranslationRecord>>();
  readonly revisions: TranslationRevision[] = [];
  readonly releases = new Map<string, RecordedRelease>();
  readonly versions = new Map<string, Version>();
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

  keys(market: MarketContext): Promise<readonly TranslationKeyRecord[]> {
    return Promise.resolve(
      [...this.keysOf(market).values()].sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  }

  keysWithPrefix(market: MarketContext, prefix: string): Promise<readonly TranslationKeyRecord[]> {
    return Promise.resolve(
      [...this.keysOf(market).values()]
        .filter((entry) => entry.key.startsWith(prefix))
        .sort((a, b) => (a.key < b.key ? -1 : 1)),
    );
  }

  applySync(
    market: MarketContext,
    plan: KeySyncPlan,
    release: RecordedRelease,
    at: Temporal.Instant,
  ): Promise<readonly string[]> {
    const taken = this.applyPlan(market, plan, at);
    this.releases.set(market.marketId, release);
    return Promise.resolve(taken);
  }

  applyPageSync(
    market: MarketContext,
    plan: KeySyncPlan,
    at: Temporal.Instant,
  ): Promise<readonly string[]> {
    return Promise.resolve(this.applyPlan(market, plan, at));
  }

  private applyPlan(market: MarketContext, plan: KeySyncPlan, at: Temporal.Instant): string[] {
    const keys = this.keysOf(market);
    const rows = this.rowsOf(market);
    const taken = new Set<string>();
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
        if (row.status === 'reviewed') taken.add(row.language);
        rows.set(id, { ...row, status: to, version: row.version + 1, updatedAt: at });
      }
    };
    for (const entry of plan.insert) {
      keys.set(entry.key, {
        key: entry.key,
        kind: entry.kind,
        english: entry.english,
        fingerprint: entry.fingerprint,
        state: 'active',
      });
    }
    for (const entry of plan.changed) {
      keys.set(entry.key, { ...(keys.get(entry.key) ?? entry), ...entry, state: 'active' });
      move(entry.key, ['draft', 'reviewed', 'needs-approval'], 'changed', entry.fingerprint);
    }
    for (const entry of plan.revived) {
      keys.set(entry.key, { ...(keys.get(entry.key) ?? entry), ...entry, state: 'active' });
      move(entry.key, ['obsolete'], 'changed');
    }
    for (const key of plan.obsolete) {
      const current = keys.get(key);
      if (current !== undefined) keys.set(key, { ...current, state: 'obsolete' });
      move(key, ['draft', 'reviewed', 'needs-approval', 'changed'], 'obsolete');
    }
    return [...taken].sort();
  }

  findKey(market: MarketContext, key: string): Promise<TranslationKeyRecord | null> {
    return Promise.resolve(this.keysOf(market).get(key) ?? null);
  }

  find(market: MarketContext, language: string, key: string): Promise<TranslationRecord | null> {
    return Promise.resolve(this.rowsOf(market).get(`${language}\u0000${key}`) ?? null);
  }

  ofLanguage(market: MarketContext, language: string): Promise<readonly TranslationRecord[]> {
    return Promise.resolve(
      [...this.rowsOf(market).values()].filter((r) => r.language === language),
    );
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
        approvedByAccountId: change.approvedByAccountId,
        version: change.expectedVersion + 1,
        updatedAt: change.at,
      });
      this.revisions.push(revision);
      return Promise.resolve(true);
    }
    return Promise.resolve(false);
  }

  private isPage(market: MarketContext, key: string): boolean {
    return this.keysOf(market).get(key)?.kind === 'page';
  }

  reviewedTexts(market: MarketContext, language: string): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter(
            (r) =>
              r.language === language && r.status === 'reviewed' && !this.isPage(market, r.key),
          )
          .map((r) => [r.key, r.text]),
      ),
    );
  }

  previewTexts(market: MarketContext, language: string): Promise<ReadonlyMap<string, string>> {
    return Promise.resolve(
      new Map(
        [...this.rowsOf(market).values()]
          .filter(
            (r) =>
              r.language === language && r.status !== 'obsolete' && !this.isPage(market, r.key),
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
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<void> {
    const id = `${market.marketId}\u0000${language}`;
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
    at: Temporal.Instant,
    windowMs: number,
  ): Promise<number> {
    const id = `${market.marketId}\u0000${language}`;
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
