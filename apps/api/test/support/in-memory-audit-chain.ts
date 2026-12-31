import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, ContentHash, MarketContext, Result } from '@mondapac/shared-kernel';
import type { OpenedEpoch, SealCoverage } from '../../src/platform/audit/audit-chain-epochs';
import { inAuditTimeRange } from '../../src/platform/audit/audit-chain-policy';
import {
  CheckpointConflictError,
  compareKeys,
  keyOf,
  SealInsertConflictError,
  type SealPosition,
  type AuditChainStore,
  type CheckpointRecord,
  type OutOfRangeSealScope,
  type SealKey,
  type SealRecord,
  type SealWithRow,
  type Watermark,
} from '../../src/platform/audit/audit-chain-store';
import type { AuditAlertCode } from '../../src/platform/audit/audit-alerts';
import type { SealerFinding, SealerFindings } from '../../src/platform/audit/audit-check-recorder';
import type { AuditRowRecord } from '../../src/platform/audit/audit-hash';
import {
  AnchorConflictError,
  type AnchorReading,
  type AnchorScope,
  type AnchorSink,
  type AnchorSource,
  type ChainAnchor,
  type ReadEpoch,
  type StoredAnchor,
  type StoredGeneses,
  type VerifiedChain,
} from '../../src/platform/audit/anchor-sink';
import type { UnitOfWork, UnitOfWorkOptions } from '../../src/platform/unit-of-work/unit-of-work';

// In-memory doubles of the audit chain's ports, for the unit tests of the sealer and the
// verifier (docs/design/domain/platform-audit.md 16, "Unit"). They keep the keys of the seal
// table (docs/design/data/platform.md 11.3): the primary key (market, epoch, chain_seq), the
// unique key (market, epoch, occurred_at, id) and the foreign key to the row with its time. The
// database behaviour itself is covered by test/db/platform-audit-chain.db-spec.ts.

const inWindow = (row: AuditRowRecord, from: Temporal.Instant, upTo: SealKey) =>
  Temporal.Instant.compare(row.occurredAt, from) >= 0 && compareKeys(keyOf(row), upTo) <= 0;

const byKey = (a: AuditRowRecord, b: AuditRowRecord) => compareKeys(keyOf(a), keyOf(b));

/** The chain tables of every Market, in memory. Tests may edit them to tamper. */
export class InMemoryAuditChainStore implements AuditChainStore {
  readonly rows: AuditRowRecord[] = [];
  seals: SealRecord[] = [];
  checkpoints: CheckpointRecord[] = [];
  /** The opened epochs, with their Market. */
  epochs: (OpenedEpoch & { readonly marketId: string })[] = [];
  /** Runs before each insert of seals: a concurrent sealer, in a test. */
  beforeInsert: ((market: MarketContext, seals: readonly SealRecord[]) => void) | null = null;
  /** Runs after each read of a range of seals: a chain that grows during a verification. */
  afterSealsBetween: (() => void) | null = null;
  /** Makes the next insert of seals fail with this error, once. */
  failNextInsert: Error | null = null;
  /** Makes every read of the last seals throw, until reset: a database gone. */
  failReads: Error | null = null;
  /** How many reads of some kinds ran: the cost of check (d) in a test. */
  readonly reads = { unsealedRows: 0, nextRowTime: 0, earliestRowTime: 0 };

  /** The Market of every row ever added, so a seal keeps its Market when a test deletes its row. */
  private readonly marketOfRow = new Map<string, string>();

  addRow(row: AuditRowRecord): void {
    this.rows.push(row);
    this.marketOfRow.set(row.id, row.marketId);
  }

  private sealsOf(market: MarketContext, epoch?: number): SealRecord[] {
    const ids = new Set(
      [...this.marketOfRow]
        .filter(([, marketId]) => marketId === market.marketId)
        .map(([id]) => id),
    );
    return this.seals.filter(
      (seal) =>
        ids.has(seal.auditLogId) &&
        (epoch === undefined || seal.epoch === epoch) &&
        inAuditTimeRange(seal.sealedAt) &&
        inAuditTimeRange(seal.auditOccurredAt),
    );
  }

  /** Every seal of a Market, out-of-range times included. */
  private allSealsOf(market: MarketContext): SealRecord[] {
    return this.seals.filter((seal) => this.marketOfRow.get(seal.auditLogId) === market.marketId);
  }

  private rowsOf(market: MarketContext): AuditRowRecord[] {
    return this.rows
      .filter((row) => row.marketId === market.marketId && inAuditTimeRange(row.occurredAt))
      .sort(byKey);
  }

  openedEpochs(market: MarketContext): Promise<OpenedEpoch[]> {
    return Promise.resolve(
      this.epochs
        .filter(({ marketId }) => marketId === market.marketId)
        .sort((a, b) => a.epoch - b.epoch),
    );
  }

  async insertEpoch(market: MarketContext, epoch: OpenedEpoch): Promise<boolean> {
    if ((await this.openedEpochs(market)).some((row) => row.epoch === epoch.epoch)) return false;
    this.epochs.push({ ...epoch, marketId: market.marketId });
    return true;
  }

  highestEpochUsed(market: MarketContext, below: number): Promise<number> {
    const checkpoints = this.checkpoints.filter(
      (c) => (c as CheckpointRecord & { marketId?: string }).marketId === market.marketId,
    );
    const used = [...this.sealsOf(market), ...checkpoints]
      .map(({ epoch }) => epoch)
      .filter((epoch) => epoch < below);
    return Promise.resolve(Math.max(0, ...used));
  }

  lastSeals(market: MarketContext, epoch: number, count: number): Promise<SealRecord[]> {
    if (this.failReads !== null) return Promise.reject(this.failReads);
    const seals = this.sealsOf(market, epoch).sort((a, b) =>
      a.chainSeq < b.chainSeq ? 1 : a.chainSeq > b.chainSeq ? -1 : 0,
    );
    return Promise.resolve(seals.slice(0, count));
  }

  watermark(market: MarketContext, epoch: number): Promise<Watermark | null> {
    let best: SealRecord | null = null;
    for (const seal of this.sealsOf(market, epoch)) {
      const key = { occurredAt: seal.auditOccurredAt, auditLogId: seal.auditLogId };
      if (
        best === null ||
        compareKeys(key, { occurredAt: best.auditOccurredAt, auditLogId: best.auditLogId }) > 0
      ) {
        best = seal;
      }
    }
    return Promise.resolve(
      best === null
        ? null
        : {
            occurredAt: best.auditOccurredAt,
            auditLogId: best.auditLogId,
            chainSeq: best.chainSeq,
          },
    );
  }

  rowsAbove(
    market: MarketContext,
    after: SealKey | null,
    settledUntil: Temporal.Instant,
    limit: number,
  ): Promise<AuditRowRecord[]> {
    return Promise.resolve(
      this.rowsOf(market)
        .filter(
          (row) =>
            Temporal.Instant.compare(row.occurredAt, settledUntil) <= 0 &&
            (after === null || compareKeys(keyOf(row), after) > 0),
        )
        .slice(0, limit),
    );
  }

  unsealedRows(
    market: MarketContext,
    sealedIn: readonly SealCoverage[],
    from: Temporal.Instant,
    upTo: SealKey,
    limit: number,
    after?: SealKey,
  ): Promise<AuditRowRecord[]> {
    this.reads.unsealedRows += 1;
    const sealed = new Set(
      sealedIn.flatMap(({ epoch, upTo }) =>
        this.sealsOf(market, epoch)
          .filter((seal) => upTo === null || seal.chainSeq <= upTo)
          .map((seal) => `${seal.auditOccurredAt.toString()} ${seal.auditLogId}`),
      ),
    );
    return Promise.resolve(
      this.rowsOf(market)
        .filter(
          (row) =>
            inWindow(row, from, upTo) &&
            // By time and id, as the seal's unique key: a row that was moved has no seal.
            !sealed.has(`${row.occurredAt.toString()} ${row.id}`) &&
            (after === undefined || compareKeys(keyOf(row), after) > 0),
        )
        .slice(0, limit),
    );
  }

  insertSeals(market: MarketContext, seals: readonly SealRecord[]): Promise<void> {
    this.beforeInsert?.(market, seals);
    if (this.failNextInsert !== null) {
      const error = this.failNextInsert;
      this.failNextInsert = null;
      return Promise.reject(error);
    }
    const existing = this.sealsOf(market);
    for (const seal of seals) {
      const row = this.rows.find((r) => r.id === seal.auditLogId && r.marketId === market.marketId);
      if (
        row === undefined ||
        row.occurredAt.epochNanoseconds !== seal.auditOccurredAt.epochNanoseconds
      ) {
        return Promise.reject(new Error('foreign key: no such row'));
      }
      const all = [...existing, ...seals.slice(0, seals.indexOf(seal))];
      if (all.some((s) => s.epoch === seal.epoch && s.chainSeq === seal.chainSeq)) {
        return Promise.reject(new SealInsertConflictError('position-taken'));
      }
      if (all.some((s) => s.epoch === seal.epoch && s.auditLogId === seal.auditLogId)) {
        return Promise.reject(new SealInsertConflictError('row-sealed'));
      }
    }
    this.seals.push(...seals);
    return Promise.resolve();
  }

  sealsOfRows(
    market: MarketContext,
    epoch: number,
    keys: readonly SealKey[],
  ): Promise<SealRecord[]> {
    return Promise.resolve(
      this.sealsOf(market, epoch).filter((s) =>
        keys.some(
          (key) =>
            compareKeys(key, { occurredAt: s.auditOccurredAt, auditLogId: s.auditLogId }) === 0,
        ),
      ),
    );
  }

  private checkpointsOf(market: MarketContext, epoch: number): CheckpointRecord[] {
    return this.checkpoints
      .filter((c) => (c as CheckpointRecord & { marketId?: string }).marketId === market.marketId)
      .filter((c) => c.epoch === epoch && inAuditTimeRange(c.createdAt))
      .sort((a, b) => (a.chainSeq < b.chainSeq ? -1 : a.chainSeq > b.chainSeq ? 1 : 0));
  }

  latestCheckpoint(
    market: MarketContext,
    epoch: number,
    atOrBelow?: bigint,
  ): Promise<CheckpointRecord | null> {
    const fitting = this.checkpointsOf(market, epoch).filter(
      (c) => atOrBelow === undefined || c.chainSeq <= atOrBelow,
    );
    return Promise.resolve(fitting.at(-1) ?? null);
  }

  insertCheckpoint(market: MarketContext, checkpoint: CheckpointRecord): Promise<void> {
    const taken = this.checkpoints.some(
      (c) =>
        (c as CheckpointRecord & { marketId?: string }).marketId === market.marketId &&
        c.epoch === checkpoint.epoch &&
        c.chainSeq === checkpoint.chainSeq,
    );
    if (taken) return Promise.reject(new CheckpointConflictError());
    this.checkpoints.push({ ...checkpoint, marketId: market.marketId } as CheckpointRecord);
    return Promise.resolve();
  }

  sealsBetween(
    market: MarketContext,
    epoch: number,
    fromSeq: bigint,
    toSeq: bigint,
    limit: number,
  ): Promise<SealWithRow[]> {
    const found = this.sealsOf(market, epoch)
      .filter((s) => s.chainSeq >= fromSeq && s.chainSeq <= toSeq)
      .sort((a, b) => (a.chainSeq < b.chainSeq ? -1 : a.chainSeq > b.chainSeq ? 1 : 0))
      .slice(0, limit)
      .map((seal) => ({
        seal,
        row:
          this.rows.find((r) => r.id === seal.auditLogId && inAuditTimeRange(r.occurredAt)) ?? null,
      }));
    this.afterSealsBetween?.();
    return Promise.resolve(found);
  }

  checkpointsBetween(
    market: MarketContext,
    epoch: number,
    fromSeq: bigint,
    toSeq: bigint,
  ): Promise<CheckpointRecord[]> {
    return Promise.resolve(
      this.checkpointsOf(market, epoch).filter((c) => c.chainSeq >= fromSeq && c.chainSeq <= toSeq),
    );
  }

  checkpointsAboveEpoch(
    market: MarketContext,
    epoch: number,
    limit: number,
  ): Promise<CheckpointRecord[]> {
    const epochs = new Set(this.checkpoints.map((c) => c.epoch).filter((e) => e > epoch));
    return Promise.resolve(
      [...epochs]
        .sort((a, b) => a - b)
        .flatMap((above) => this.checkpointsOf(market, above))
        .slice(0, limit),
    );
  }

  sealsOfEpochsBetween(
    market: MarketContext,
    above: number,
    below: number | null,
    limit: number,
  ): Promise<SealRecord[]> {
    return Promise.resolve(
      this.sealsOf(market)
        .filter((s) => s.epoch > above && (below === null || s.epoch < below))
        .slice(0, limit),
    );
  }

  rowsAfter(
    market: MarketContext,
    after: Temporal.Instant,
    limit: number,
  ): Promise<AuditRowRecord[]> {
    return Promise.resolve(
      this.rowsOf(market)
        .filter((row) => Temporal.Instant.compare(row.occurredAt, after) > 0)
        .slice(0, limit),
    );
  }

  earliestRowTime(market: MarketContext): Promise<Temporal.Instant | null> {
    this.reads.earliestRowTime += 1;
    return Promise.resolve(this.rowsOf(market)[0]?.occurredAt ?? null);
  }

  nextRowTime(
    market: MarketContext,
    atOrAfter: Temporal.Instant,
  ): Promise<Temporal.Instant | null> {
    this.reads.nextRowTime += 1;
    return Promise.resolve(
      this.rowsOf(market).find((row) => Temporal.Instant.compare(row.occurredAt, atOrAfter) >= 0)
        ?.occurredAt ?? null,
    );
  }

  rowsOutOfRange(market: MarketContext, limit: number): Promise<string[]> {
    return Promise.resolve(
      this.rows
        .filter((row) => row.marketId === market.marketId && !inAuditTimeRange(row.occurredAt))
        .map((row) => row.id)
        .sort()
        .slice(0, limit),
    );
  }

  sealsOutOfRange(
    market: MarketContext,
    limit: number,
    scope: OutOfRangeSealScope,
  ): Promise<SealPosition[]> {
    const within = (s: SealRecord) =>
      scope.mode === 'full' ||
      s.epoch > scope.maxKnownEpoch ||
      (s.epoch === scope.epoch && s.chainSeq >= scope.fromSeq);
    return Promise.resolve(
      this.allSealsOf(market)
        .filter((s) => !inAuditTimeRange(s.sealedAt) || !inAuditTimeRange(s.auditOccurredAt))
        .filter(within)
        .sort((a, b) =>
          a.epoch !== b.epoch
            ? a.epoch - b.epoch
            : a.chainSeq < b.chainSeq
              ? -1
              : a.chainSeq > b.chainSeq
                ? 1
                : 0,
        )
        .map(({ epoch, chainSeq, auditLogId }) => ({ epoch, chainSeq, auditLogId }))
        .slice(0, limit),
    );
  }

  checkpointsOutOfRange(
    market: MarketContext,
    limit: number,
  ): Promise<{ epoch: number; chainSeq: bigint }[]> {
    return Promise.resolve(
      this.checkpoints
        .filter(
          (c) =>
            (c as CheckpointRecord & { marketId?: string }).marketId === market.marketId &&
            !inAuditTimeRange(c.createdAt),
        )
        .map(({ epoch, chainSeq }) => ({ epoch, chainSeq }))
        .slice(0, limit),
    );
  }

  /** Replaces one stored seal (tampering, in a test). */
  replaceSeal(
    epoch: number,
    chainSeq: bigint,
    change: Partial<SealRecord>,
    marketId: string,
  ): void {
    const ids = new Set(
      [...this.marketOfRow].filter(([, owner]) => owner === marketId).map(([id]) => id),
    );
    this.seals = this.seals.map((seal) =>
      ids.has(seal.auditLogId) && seal.epoch === epoch && seal.chainSeq === chainSeq
        ? { ...seal, ...change }
        : seal,
    );
  }
}

/**
 * A UnitOfWork with no database: `run` calls `work` once, read-only or not. Counts the units it
 * ran by kind, so a test can check that the verifier reads in read-only units only (ADR-0025).
 */
export class FakeUnitOfWork implements UnitOfWork {
  readonly units: ('read-only' | 'read-write')[] = [];

  async run<T, E>(
    _market: MarketContext,
    work: () => Promise<Result<T, E>>,
    options: UnitOfWorkOptions = {},
  ): Promise<Result<T, E>> {
    this.units.push(options.readOnly === true ? 'read-only' : 'read-write');
    return work();
  }

  runOnce(): never {
    throw new Error('FakeUnitOfWork: runOnce is not used by the audit chain');
  }
}

/** Keeps what the sealer tells about its runs. */
export class RecordingSealerFindings implements SealerFindings {
  readonly runs: { found: readonly SealerFinding[]; over: readonly AuditAlertCode[] }[] = [];

  sealerRan(
    _context: CallContext,
    found: readonly SealerFinding[],
    over: readonly AuditAlertCode[],
  ): Promise<void> {
    this.runs.push({ found, over });
    return Promise.resolve();
  }
}

/** An anchor that records what it is sent and can be read back, version by version. */
export class RecordingAnchor implements AnchorSink, AnchorSource {
  readonly checkpoints: ChainAnchor[] = [];
  readonly heartbeats: ChainAnchor[] = [];
  /** Extra versions stored under a key, as an overwrite would leave them (tests). */
  readonly extraVersions = new Map<string, ContentHash[]>();
  down = false;
  /** Only checkpoints cannot be sent. */
  checkpointsDown = false;
  /** The key holds something else than what is sent. */
  conflict = false;
  /** Why a read has gaps; the anchors it did read are answered. */
  missing: string | null = null;
  /** The scope of every read. */
  readonly reads: AnchorScope[] = [];
  /** Damaged objects a read answers with, beside the anchors. */
  readonly damaged: StoredAnchor[] = [];

  checkpoint(anchor: ChainAnchor): Promise<void> {
    if (this.conflict) return Promise.reject(new AnchorConflictError());
    if (this.down || this.checkpointsDown) {
      return Promise.reject(new Error('anchor unreachable'));
    }
    this.checkpoints.push(anchor);
    return Promise.resolve();
  }

  heartbeat(anchor: ChainAnchor): Promise<void> {
    if (this.conflict) return Promise.reject(new AnchorConflictError());
    if (this.down) return Promise.reject(new Error('anchor unreachable'));
    this.heartbeats.push(anchor);
    return Promise.resolve();
  }

  readonly verifiedChains: VerifiedChain[] = [];

  verified(chain: VerifiedChain): Promise<void> {
    if (this.down) return Promise.reject(new Error('anchor unreachable'));
    this.verifiedChains.push(chain);
    return Promise.resolve();
  }

  /** The genesis texts, by Market and epoch, version by version. */
  readonly genesisTexts = new Map<string, string[]>();
  genesesDown = false;

  genesis(marketId: string, epoch: number, text: string): Promise<void> {
    if (this.down || this.genesesDown) return Promise.reject(new Error('anchor unreachable'));
    const stored = this.genesisTexts.get(`${marketId}/${epoch}`) ?? [];
    if (stored.some((version) => version !== text)) {
      return Promise.reject(new AnchorConflictError());
    }
    this.genesisTexts.set(`${marketId}/${epoch}`, [text]);
    return Promise.resolve();
  }

  geneses(marketId: string): Promise<StoredGeneses> {
    if (this.down || this.genesesDown) return Promise.reject(new Error('anchor unreachable'));
    const byEpoch = new Map(
      [...this.genesisTexts].flatMap(([key, texts]) => {
        const [market, epoch] = key.split('/');
        return market === marketId ? [[Number(epoch), { texts, damaged: false }] as const] : [];
      }),
    );
    return Promise.resolve({ byEpoch, stray: false });
  }

  anchors(
    marketId: string,
    { number: epoch }: ReadEpoch,
    scope: AnchorScope,
  ): Promise<AnchorReading> {
    this.reads.push(scope);
    if (this.down) return Promise.resolve({ anchors: [], missing: 'TimeoutError' });
    const positions = new Map<bigint, ContentHash[]>();
    const written = new Map<bigint, Temporal.Instant>();
    for (const sent of [...this.checkpoints, ...this.heartbeats]) {
      if (sent.marketId !== marketId || sent.epoch !== epoch) continue;
      const before = written.get(sent.chainSeq);
      if (before === undefined || Temporal.Instant.compare(sent.at, before) < 0) {
        written.set(sent.chainSeq, sent.at);
      }
      positions.set(sent.chainSeq, [...(positions.get(sent.chainSeq) ?? []), sent.chainHash]);
    }
    return Promise.resolve({
      anchors: [
        ...this.damaged,
        ...[...positions].map(([chainSeq, versions]) => ({
          chainSeq,
          writtenAt: written.get(chainSeq)!,
          versions: [
            ...versions,
            ...(this.extraVersions.get(`${marketId}/${epoch}/${chainSeq}`) ?? []),
          ],
        })),
      ],
      missing: this.missing,
    });
  }
}
