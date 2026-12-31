import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext } from '@mondapac/shared-kernel';
import { TransactionConflictError } from '../unit-of-work/errors';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import { logAuditAlert, type AuditAlertCode } from './audit-alerts';
import {
  ANCHOR_ALERT_AGAIN_AFTER,
  ANCHOR_ALERT_EVERY,
  ANCHOR_RETRY_EVERY,
  ANCHOR_SEND_MS,
  CHECKPOINT_EVERY,
  CHECKPOINT_ROWS,
  LAG_ALERT_AFTER,
  LATE_SCAN_EVERY,
  LATE_SCAN_WINDOW,
  SEAL_BATCH_SIZE,
  SEAL_JOB_MAX_RUN_MS,
  SETTLE_WINDOW,
  STALL_RUNS,
} from './audit-chain-policy';
import { chainEpochs, coverageOf, currentEpoch, type ChainEpoch } from './audit-chain-epochs';
import {
  CheckpointConflictError,
  compareKeys,
  keyOf,
  SealInsertConflictError,
  type AuditChainStore,
  type CheckpointRecord,
  type SealRecord,
  type Watermark,
} from './audit-chain-store';
import { NO_PLACE, type SealerFinding, type SealerFindings } from './audit-check-recorder';
import { SEALER_CONDITIONS } from './audit-finding-policy';
import {
  AUDIT_HASH_VERSION,
  chainHashOf,
  chainHashText,
  hashAuditRow,
  KNOWN_HASH_VERSIONS,
  sameHash,
  type AuditRowRecord,
} from './audit-hash';
import { utcDate, type AnchorKind } from './anchor-object';
import {
  AnchorConflictError,
  AnchorStoreUnavailableError,
  type AnchorSink,
  type ChainAnchor,
} from './anchor-sink';

/** The part of a run's time in which a new batch may still start; the rest is margin. */
const RUN_BUDGET_MS = SEAL_JOB_MAX_RUN_MS - 15_000;

/** The part of a run's time in which an anchor may still be sent, so that a run ends in time. */
const SEND_BUDGET_MS = SEAL_JOB_MAX_RUN_MS - ANCHOR_SEND_MS;

/** The far end of the uuid order: a key above every id at one instant. */
const MAX_UUID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

/** What one run did for one Market. */
export interface SealRun {
  readonly marketId: string;
  /** Seals this run committed. */
  readonly sealed: number;
  /** Of them, sealed `late` (PA 6.1 option A). */
  readonly late: number;
  /** Why the run ended. */
  readonly ended:
    | 'idle'
    | 'time-spent'
    | 'chain-broken'
    | 'watermark-future'
    | 'lost-race'
    | 'duplicate-row'
    | 'checkpoint-conflict';
  /** Whether settled rows were waiting for a seal this run (PA 7.1 step 8). */
  readonly pending: boolean;
  /** Consecutive runs with waiting rows and a head that did not move. */
  readonly stalledRuns: number;
}

/** What an anchor copies of a seal or checkpoint. */
type AnchoredHead = Pick<SealRecord, 'epoch' | 'chainSeq' | 'chainHash' | 'hashVersion'>;

/** What the sealer remembers of a Market between runs: in memory, per worker process. */
interface MarketState {
  /**
   * Set while this process seals what waited before it started: until a run ends that left nothing
   * for the next one, and no longer than this. Null after that.
   */
  catchUpUntil: Temporal.Instant | null;
  /** The epoch the rest of this is about; null until the first batch read it. */
  epoch: number | null;
  /** The last late-row scan; null until the first run of this process (F3). */
  lateScanAt: Temporal.Instant | null;
  /** Whether the rows just below the starting watermark of this epoch were all scanned. */
  startScanned: boolean;
  /** The UTC date of the last heartbeat this process sent. */
  heartbeatDate: string | null;
  /**
   * The last checkpoint this process wrote; null until its first. When the next is due comes from
   * here, never from the checkpoint table: a row planted there, dated in the future or far above
   * the head, would otherwise put off every anchor.
   */
  checkpoint: { readonly at: Temporal.Instant; readonly chainSeq: bigint } | null;
  /** The last head anchored without a checkpoint row, because nothing followed it for an hour. */
  quietAnchor: bigint | null;
  /** A checkpoint the anchor store did not take yet. */
  unsent: AnchoredHead | null;
  /**
   * After a failed send, that kind of anchor is not sent again before this. Each has its own: a
   * checkpoint that cannot be sent must not hold back the heartbeat.
   */
  readonly retryAt: Record<AnchorKind, Temporal.Instant | null>;
  /** Whether the store took an anchor of this process at all; with nothing `failing`, it works. */
  anchorSent: boolean;
  /** What the run under way found, for {@link SealerFindings}. */
  found: SealerFinding[];
  /** The kinds of anchor whose last send failed: an outage of the store while there is one. */
  readonly failing: Set<AnchorKind>;
  /** When `audit.anchor.failed` was last alerted, and whether that was in this outage. */
  outageAlert: { readonly at: Temporal.Instant; readonly current: boolean } | null;
  /** The head seen at the end of the previous run; undefined before the first run. */
  lastHeadSeq: bigint | null | undefined;
  stalledRuns: number;
}

/** What a process knows of a chain it has not met yet. */
function freshChain() {
  return {
    lateScanAt: null,
    startScanned: false,
    heartbeatDate: null,
    checkpoint: null,
    quietAnchor: null,
    unsent: null,
    lastHeadSeq: undefined,
    stalledRuns: 0,
  } satisfies Partial<MarketState>;
}

/** What a batch unit read, kept outside it for the conflict path. */
interface BatchSeen {
  head: SealRecord | null;
  selected: readonly AuditRowRecord[];
}

/** One batch's outcome inside its unit. */
type BatchOutcome =
  | { readonly kind: 'broken'; readonly head: SealRecord }
  | {
      readonly kind: 'watermark-future';
      readonly head: SealRecord | null;
      readonly watermark: Watermark;
    }
  | {
      readonly kind: 'idle';
      readonly head: SealRecord | null;
      readonly scanned: boolean;
      readonly startDone: boolean;
    }
  | {
      readonly kind: 'sealed';
      readonly seals: readonly SealRecord[];
      readonly lateCount: number;
      readonly flagged: readonly SealRecord[];
      readonly checkpoint: CheckpointRecord | null;
      readonly scanned: boolean;
      /** The rows just below the starting watermark were all looked at. */
      readonly startDone: boolean;
      readonly full: boolean;
    };

/**
 * The sealer of docs/design/domain/platform-audit.md 7 (`platform.audit-seal`, worker only).
 * Platform infrastructure like the relay: not a use case, no gate; it runs with the scheduler's
 * system `JobContext`, one hosted Market at a time, and every statement goes through the
 * guarded `tx(market)` of its own units. It writes no audit rows.
 *
 * One run, per Market (PA 7.1):
 * 1. **Head.** Each batch is one read-write unit (READ COMMITTED) that reads the head and its
 *    predecessor of the current epoch (the last one an operator opened, never read from the
 *    seals; F12) and recomputes the head's link. A broken link stops this Market: `audit.chain.broken`. The
 *    sealer never repairs anything.
 * 2. **Watermark,** the greatest sealed `(occurred_at, id)` of the epoch, from the seal's
 *    unique key, never from the head, or where the epoch started when that is later (9.1). One later than `now - S` stops this Market:
 *    `audit.seal.watermark-future` (Hassan N1 a).
 * 3. **Batch:** up to 500 settled rows above the watermark (`occurred_at <= now - S`, `now`
 *    from the Clock), hashed as read back, given `chain_seq` head + 1, ..., inserted together.
 * 4. **Late rows,** on the first run of the process and then at most every 5 minutes: unsealed
 *    rows in `[watermark - 24 h, watermark]`, sealed in the same batch with `late = true`, each
 *    alerting `audit.seal.late-row`. A process that enters a later epoch looks below the starting
 *    watermark first, at the rows whose seal the new epoch does not accept.
 * 5. **Checkpoint,** in the unit of a batch that moved the head, when 1 hour or 10 000 seals
 *    passed since the last one of this process (or it wrote none yet); sent to the `AnchorSink` after commit.
 *    A head that then stays quiet is anchored too, an hour after that checkpoint, with no row.
 * 6. **Heartbeat** of the current head to the `AnchorSink` once per UTC date, with no checkpoint row.
 * 7. **Lag:** `audit.seal.lagging` when the oldest settled unsealed row is older than 15 min. Rows
 *    that waited while no worker ran are no alert for the process that seals them now: a warning
 *    line, for as long as its runs get through and for 15 minutes at most.
 * 8. **Stalled:** `audit.seal.stalled` when rows wait (on either side of the watermark) and the
 *    head has not moved for 3 consecutive runs.
 *
 * A lost race (`23505` on the primary key, `55P03`, `40P01`) ends the Market's run at info
 * level. A selected row that is already sealed (`23505` on the unique key) ends it with
 * `audit.seal.duplicate-row` unless the head moved meanwhile. A row `canonicalJson` refuses is
 * sealed with the fallback hash and flagged `audit.row.noncanonical`: no row stops the sealer.
 */
export class AuditSealer {
  private readonly logger = new Logger('AuditSealer');
  private readonly markets = new Map<string, MarketState>();

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditChainStore,
    private readonly anchors: AnchorSink,
    private readonly clock: Clock,
    /** Keeps what a run found and alerts (PA 8.1). */
    private readonly findings: SealerFindings,
  ) {}

  /**
   * One run for the context's Market. Safe to run twice and at once (PA 7.2). A run that throws
   * (the database gone, an unknown error) alerts `audit.seal.failed` with the Market and epoch
   * only, counts toward `audit.seal.stalled` as a run with waiting rows and an unmoved head, and
   * rethrows to the scheduler (Hassan, 6b review M2).
   */
  async run(context: CallContext): Promise<SealRun> {
    const marketId = context.market.marketId;
    const state = this.stateOf(marketId);
    state.found = [];
    const over: AuditAlertCode[] = [];
    try {
      const run = await this.runOnce(context, state);
      // More to seal, or another sealer at the same work: the next run may still be catching up.
      if (run.ended !== 'time-spent' && run.ended !== 'lost-race') state.catchUpUntil = null;
      if (run.ended === 'idle' || run.ended === 'time-spent') over.push(...SEALER_CONDITIONS);
      if (state.anchorSent && state.failing.size === 0) over.push('audit.anchor.failed');
      return run;
    } catch (error) {
      state.stalledRuns += 1;
      state.catchUpUntil = null;
      logAuditAlert(this.logger, 'audit.seal.failed', { marketId, epoch: state.epoch });
      // One failed run is a log line; the third in a row is `audit.seal.stalled`, which is kept.
      this.alertStalled(marketId, state, state.lastHeadSeq ?? null);
      throw error;
    } finally {
      await this.findings.sealerRan(context, state.found, over);
    }
  }

  private alertStalled(marketId: string, state: MarketState, headSeq: bigint | null): void {
    if (state.stalledRuns >= STALL_RUNS) {
      state.found.push({ code: 'audit.seal.stalled', ...NO_PLACE });
      logAuditAlert(
        this.logger,
        'audit.seal.stalled',
        { marketId, epoch: state.epoch, chainSeq: headSeq },
        { runs: state.stalledRuns },
      );
    }
  }

  private async runOnce(context: CallContext, state: MarketState): Promise<SealRun> {
    const market = context.market;
    const marketId = market.marketId;
    const started = this.clock.now();
    const deadline = started.add({ milliseconds: RUN_BUDGET_MS });

    let sealed = 0;
    let late = 0;
    let pending = false;
    let head: SealRecord | null = null;
    let ended: SealRun['ended'];
    let first = true;

    for (;;) {
      const now = this.clock.now();
      const settledUntil = now.subtract(SETTLE_WINDOW);
      const checkLag = first;
      first = false;
      let outcome: BatchOutcome;
      // What the unit read, kept for a conflict: the head it built on and the rows it chose.
      const seen: BatchSeen = { head: null, selected: [] };
      try {
        const result = await this.unitOfWork.run(market, async () =>
          ok(await this.batch(market, state, now, settledUntil, checkLag, seen)),
        );
        if (!result.ok) throw new Error('AuditSealer: a batch unit returned err');
        outcome = result.value;
      } catch (error) {
        const conflict = await this.conflictOf(error, market, state, seen.head, seen.selected);
        if (conflict === null) throw error;
        pending = true;
        ended = conflict.ended;
        head = conflict.head ?? head;
        break;
      }

      if (outcome.kind === 'broken') {
        head = outcome.head;
        this.alertPlace(marketId, state, 'audit.chain.broken', {
          epoch: outcome.head.epoch,
          chainSeq: outcome.head.chainSeq,
          auditLogId: outcome.head.auditLogId,
          observed: outcome.head.chainHash,
        });
        ended = 'chain-broken';
        pending = await this.rowsWait(market, settledUntil);
        break;
      }
      if (outcome.kind === 'watermark-future') {
        head = outcome.head;
        this.alertPlace(marketId, state, 'audit.seal.watermark-future', {
          epoch: state.epoch,
          chainSeq: outcome.watermark.chainSeq,
          auditLogId: outcome.watermark.auditLogId,
          observed: null,
        });
        ended = 'watermark-future';
        pending = await this.rowsWait(market, settledUntil);
        break;
      }
      if (outcome.scanned) state.lateScanAt = now;
      if (outcome.startDone) state.startScanned = true;
      if (outcome.kind === 'idle') {
        head = outcome.head;
        if (outcome.startDone) continue;
        ended = 'idle';
        break;
      }

      // Sealed and committed.
      pending = true;
      sealed += outcome.seals.length;
      late += outcome.lateCount;
      head = outcome.seals[outcome.seals.length - 1]!;
      for (const seal of outcome.seals.slice(0, outcome.lateCount)) {
        this.alertPlace(marketId, state, 'audit.seal.late-row', { ...seal, observed: null });
      }
      for (const seal of outcome.flagged) {
        this.alertPlace(marketId, state, 'audit.row.noncanonical', {
          ...seal,
          observed: seal.rowHash,
        });
      }
      if (outcome.checkpoint !== null) {
        const { createdAt, chainSeq } = outcome.checkpoint;
        state.checkpoint = { at: createdAt, chainSeq };
        // A newer checkpoint covers one that is still unsent.
        state.unsent = outcome.checkpoint;
        await this.sendCheckpoint(market, state);
      }
      if (!outcome.full && !outcome.startDone) {
        ended = 'idle';
        break;
      }
      if (Temporal.Instant.compare(this.clock.now(), deadline) >= 0) {
        ended = 'time-spent';
        break;
      }
    }

    // Step 8: the head moved when this run sealed, or another sealer moved it since last run. A
    // run that stopped the Market (step 1 or 2) is never progress, whatever head it saw: a
    // forged or broken head must not reset the count (Hassan N1 a).
    const stopped = ended === 'chain-broken' || ended === 'watermark-future';
    const headSeq = head?.chainSeq ?? null;
    const moved =
      !stopped &&
      (sealed > 0 || (state.lastHeadSeq !== undefined && state.lastHeadSeq !== headSeq));
    state.lastHeadSeq = headSeq;
    state.stalledRuns = pending && !moved ? state.stalledRuns + 1 : 0;
    this.alertStalled(marketId, state, headSeq);

    // Step 5, again: rows that were followed by silence are anchored an hour after the last
    // checkpoint, once. There is no checkpoint row, because the head did not move (F2). A process
    // that sent none yet cannot know what the one before it still owed, so it sends the head now.
    if (
      !stopped &&
      head !== null &&
      state.unsent === null &&
      head.chainSeq !== state.quietAnchor &&
      (state.checkpoint === null ||
        (head.chainSeq > state.checkpoint.chainSeq &&
          Temporal.Instant.compare(started, state.checkpoint.at.add(CHECKPOINT_EVERY)) >= 0))
    ) {
      state.quietAnchor = head.chainSeq;
      state.unsent = head;
    }
    // And a checkpoint the anchor store did not take.
    const sendUntil = started.add({ milliseconds: SEND_BUDGET_MS });
    if (state.unsent !== null && this.maySend('checkpoint', state, sendUntil)) {
      await this.sendCheckpoint(market, state);
    }

    // Step 6: one heartbeat per UTC date, and one after a restart (the anchor's key is the date,
    // so a second one changes nothing), never for a Market whose sealing stopped.
    const today = utcDate(started).toString();
    if (
      !stopped &&
      head !== null &&
      state.heartbeatDate !== today &&
      this.maySend('heartbeat', state, sendUntil)
    ) {
      if (await this.send('heartbeat', market, state, head)) state.heartbeatDate = today;
    }

    return { marketId, sealed, late, ended, pending, stalledRuns: state.stalledRuns };
  }

  /** One batch inside its read-write unit (PA 7.1 steps 1 to 5). */
  private async batch(
    market: MarketContext,
    state: MarketState,
    now: Temporal.Instant,
    settledUntil: Temporal.Instant,
    checkLag: boolean,
    seen: BatchSeen,
  ): Promise<BatchOutcome> {
    const epochs = chainEpochs(await this.store.openedEpochs(market));
    const current = currentEpoch(epochs);
    const epoch = current.number;
    this.enter(state, epoch);
    const scan =
      state.lateScanAt === null ||
      Temporal.Instant.compare(now, state.lateScanAt.add(LATE_SCAN_EVERY)) >= 0;
    const [head, predecessor] = await this.store.lastSeals(market, epoch, 2);
    seen.head = head ?? null;
    seen.selected = [];
    if (head !== undefined && !this.linkHolds(current, head, predecessor ?? null)) {
      return { kind: 'broken', head };
    }
    const watermark = await this.watermarkOf(market, current);
    if (watermark !== null && Temporal.Instant.compare(watermark.occurredAt, settledUntil) > 0) {
      return { kind: 'watermark-future', head: head ?? null, watermark };
    }

    // Where the epoch started first: a seal that does not count leaves its row just below it.
    const startScan = scan && !state.startScanned ? current.start : null;
    const lateUpTo = startScan ?? watermark;
    const lateRows =
      scan && lateUpTo !== null
        ? await this.store.unsealedRows(
            market,
            coverageOf(epochs),
            lateUpTo.occurredAt.subtract(LATE_SCAN_WINDOW),
            lateUpTo,
            SEAL_BATCH_SIZE,
          )
        : [];
    const scanned = scan && startScan === null;
    const startDone = startScan !== null && lateRows.length < SEAL_BATCH_SIZE;
    const room = SEAL_BATCH_SIZE - lateRows.length;
    const rows = room > 0 ? await this.store.rowsAbove(market, watermark, settledUntil, room) : [];
    if (checkLag && rows.length > 0) {
      const oldest = rows[0]!;
      if (Temporal.Instant.compare(oldest.occurredAt.add(LAG_ALERT_AFTER), now) < 0) {
        const { marketId } = market;
        const { catchUpUntil } = state;
        if (catchUpUntil !== null && Temporal.Instant.compare(now, catchUpUntil) < 0) {
          const oldestAt = oldest.occurredAt.toString();
          this.logger.warn({ msg: 'audit.seal.catching-up', marketId, epoch, oldestAt });
        } else {
          logAuditAlert(this.logger, 'audit.seal.lagging', {
            marketId,
            epoch,
            auditLogId: oldest.id,
          });
          state.found.push({ code: 'audit.seal.lagging', ...NO_PLACE });
        }
      }
    }
    const selected = [...lateRows, ...rows];
    seen.selected = selected;
    if (selected.length === 0) {
      return { kind: 'idle', head: head ?? null, scanned, startDone };
    }

    // Chain positions head + 1, head + 2, ... in (occurred_at, id) order: the late rows are all
    // below the watermark and the batch rows above it (DP 11.8).
    const sealedAt = this.clock.now();
    let prev = head?.chainHash ?? current.prev;
    let chainSeq = head?.chainSeq ?? 0n;
    const seals: SealRecord[] = [];
    const flagged: SealRecord[] = [];
    selected.forEach((row, index) => {
      chainSeq += 1n;
      const rowHash = hashAuditRow(row);
      const isLate = index < lateRows.length;
      const chainHash = chainHashOf({
        hashVersion: AUDIT_HASH_VERSION,
        epoch,
        prev,
        chainSeq,
        late: isLate,
        rowHash: rowHash.hash,
      });
      const seal: SealRecord = {
        epoch,
        chainSeq,
        auditLogId: row.id,
        auditOccurredAt: row.occurredAt,
        rowHash: rowHash.hash,
        chainHash,
        late: isLate,
        hashVersion: AUDIT_HASH_VERSION,
        sealedAt,
      };
      seals.push(seal);
      if (!rowHash.canonical) flagged.push(seal);
      prev = chainHash;
    });
    await this.store.insertSeals(market, seals);

    // Step 5: a checkpoint only when the head moved, at the new head (F2).
    const newHead = seals[seals.length - 1]!;
    const last = state.checkpoint;
    const due =
      last === null ||
      newHead.chainSeq - last.chainSeq >= CHECKPOINT_ROWS ||
      Temporal.Instant.compare(now, last.at.add(CHECKPOINT_EVERY)) >= 0;
    let checkpoint: CheckpointRecord | null = null;
    if (due) {
      checkpoint = {
        epoch,
        chainSeq: newHead.chainSeq,
        chainHash: newHead.chainHash,
        hashVersion: newHead.hashVersion,
        createdAt: sealedAt,
      };
      await this.store.insertCheckpoint(market, checkpoint);
    }
    return {
      kind: 'sealed',
      seals,
      lateCount: lateRows.length,
      flagged,
      checkpoint,
      scanned,
      startDone,
      full: selected.length === SEAL_BATCH_SIZE,
    };
  }

  /** Forgets what was about another epoch, when the first batch in this one starts. */
  private enter(state: MarketState, epoch: number): void {
    if (state.epoch !== null && state.epoch !== epoch) {
      this.logger.log({ msg: 'audit.seal.new-epoch', epoch });
      // Also a checkpoint of the closed epoch that is still unsent: it proves nothing any more.
      Object.assign(state, freshChain());
      // What the closed epoch left unsealed waited before this one began, as at a first start.
      state.catchUpUntil = this.clock.now().add(LAG_ALERT_AFTER);
    }
    state.epoch = epoch;
  }

  /** The later of the greatest key sealed in the epoch and where the epoch started (9.1). */
  private async watermarkOf(market: MarketContext, epoch: ChainEpoch): Promise<Watermark | null> {
    const sealed = await this.store.watermark(market, epoch.number);
    const { start } = epoch;
    if (start === null || (sealed !== null && compareKeys(sealed, start) > 0)) return sealed;
    return { ...start, chainSeq: 0n };
  }

  /** Step 1: the head's link recomputes from its predecessor's stored chain hash. */
  private linkHolds(
    current: ChainEpoch,
    head: SealRecord,
    predecessor: SealRecord | null,
  ): boolean {
    if (!KNOWN_HASH_VERSIONS.includes(head.hashVersion)) return false;
    let prev: Uint8Array;
    if (head.chainSeq === 1n) {
      prev = current.prev;
    } else if (predecessor !== null && predecessor.chainSeq === head.chainSeq - 1n) {
      prev = predecessor.chainHash;
    } else {
      return false;
    }
    // The first seal of all cannot be late: there is no watermark below it.
    if (head.chainSeq === 1n && head.late && current.start === null) return false;
    const recomputed = chainHashOf({
      hashVersion: head.hashVersion,
      epoch: head.epoch,
      prev,
      chainSeq: head.chainSeq,
      late: head.late,
      rowHash: head.rowHash,
    });
    return sameHash(recomputed, head.chainHash);
  }

  /**
   * A failed batch: a lost race or a re-selected row (PA 7.1 "Duplicates", 7.2), or null for
   * any other error, which the caller rethrows.
   */
  private async conflictOf(
    error: unknown,
    market: MarketContext,
    state: MarketState,
    before: SealRecord | null,
    selected: readonly AuditRowRecord[],
  ): Promise<{
    ended: 'lost-race' | 'duplicate-row' | 'checkpoint-conflict';
    head: SealRecord | null;
  } | null> {
    if (error instanceof CheckpointConflictError) {
      // An integrity alert: the batch rolled back; the next run meets it again and stalls.
      logAuditAlert(this.logger, 'audit.checkpoint.conflict', {
        marketId: market.marketId,
        epoch: state.epoch,
        chainSeq: before === null ? null : before.chainSeq,
      });
      state.found.push({ code: 'audit.checkpoint.conflict', ...NO_PLACE });
      return { ended: 'checkpoint-conflict', head: before };
    }
    const lostRace =
      error instanceof TransactionConflictError ||
      (error instanceof SealInsertConflictError && error.conflict === 'position-taken');
    const rowSealed = error instanceof SealInsertConflictError && error.conflict === 'row-sealed';
    if (!lostRace && !rowSealed) return null;
    // Which conflict, by SQLSTATE: `23505` on the primary key, or `55P03` / `40P01`.
    const sqlState = error instanceof TransactionConflictError ? error.sqlState : '23505';

    // Read the head again, in a unit of its own.
    const reread = await this.unitOfWork.run(
      market,
      async () => {
        const epoch = currentEpoch(chainEpochs(await this.store.openedEpochs(market))).number;
        const [head] = await this.store.lastSeals(market, epoch, 1);
        const already = rowSealed
          ? await this.store.sealsOfRows(market, epoch, selected.map(keyOf))
          : [];
        return ok({ head: head ?? null, already });
      },
      { readOnly: true },
    );
    const head = reread.ok ? reread.value.head : null;
    const moved = head !== null && (before === null || head.chainSeq !== before.chainSeq);
    if (lostRace || (rowSealed && moved)) {
      this.logger.log({
        msg: 'audit.seal.lost-race',
        marketId: market.marketId,
        epoch: state.epoch,
        sqlState,
        constraint: rowSealed
          ? 'row-sealed'
          : lostRace && sqlState === '23505'
            ? 'position-taken'
            : null,
      });
      return { ended: 'lost-race', head };
    }
    state.found.push({ code: 'audit.seal.duplicate-row', ...NO_PLACE });
    for (const seal of reread.ok ? reread.value.already : []) {
      logAuditAlert(this.logger, 'audit.seal.duplicate-row', {
        marketId: market.marketId,
        epoch: seal.epoch,
        chainSeq: seal.chainSeq,
        auditLogId: seal.auditLogId,
      });
    }
    if (!reread.ok || reread.value.already.length === 0) {
      logAuditAlert(this.logger, 'audit.seal.duplicate-row', {
        marketId: market.marketId,
        epoch: state.epoch,
      });
    }
    return { ended: 'duplicate-row', head };
  }

  /**
   * Whether settled rows wait for a seal while this Market's sealing is stopped (step 8,
   * Hassan N1 a), on either side of the watermark: first one settled row above it (the keyset
   * read of every batch), and only when there is none an unsealed row of the current epoch in
   * the last 24 hours up to `now - S` (Mojtaba L1).
   */
  private async rowsWait(market: MarketContext, settledUntil: Temporal.Instant): Promise<boolean> {
    const result = await this.unitOfWork.run(
      market,
      async () => {
        const epochs = chainEpochs(await this.store.openedEpochs(market));
        const watermark = await this.watermarkOf(market, currentEpoch(epochs));
        const above = await this.store.rowsAbove(market, watermark, settledUntil, 1);
        if (above.length > 0) return ok(true);
        const below = await this.store.unsealedRows(
          market,
          coverageOf(epochs),
          settledUntil.subtract(LATE_SCAN_WINDOW),
          { occurredAt: settledUntil, auditLogId: MAX_UUID },
          1,
        );
        return ok(below.length > 0);
      },
      { readOnly: true },
    );
    return result.ok && result.value;
  }

  private async sendCheckpoint(market: MarketContext, state: MarketState): Promise<void> {
    if (state.unsent !== null && (await this.send('checkpoint', market, state, state.unsent))) {
      state.unsent = null;
    }
  }

  /** Whether a run that must end in time may send now; the next run follows in 10 seconds. */
  private maySend(kind: AnchorKind, state: MarketState, until: Temporal.Instant): boolean {
    const now = this.clock.now();
    const retryAt = state.retryAt[kind];
    return (
      Temporal.Instant.compare(now, until) < 0 &&
      (retryAt === null || Temporal.Instant.compare(now, retryAt) >= 0)
    );
  }

  /**
   * Sends one anchor; the sealer continues whatever happens. A failed send answers false: send
   * again. It alerts `audit.anchor.failed` once per outage ({@link sendFailed}); other content under the key is
   * `audit.anchor.mismatch` (true: sending again cannot change it, and the verifier reports it on
   * every run).
   */
  private async send(
    kind: AnchorKind,
    market: MarketContext,
    state: MarketState,
    head: AnchoredHead,
  ): Promise<boolean> {
    const anchor: ChainAnchor = {
      marketId: market.marketId,
      epoch: head.epoch,
      chainSeq: head.chainSeq,
      chainHash: chainHashText(head.chainHash),
      hashVersion: head.hashVersion,
      at: this.clock.now(),
    };
    try {
      await (kind === 'checkpoint'
        ? this.anchors.checkpoint(anchor)
        : this.anchors.heartbeat(anchor));
      this.sendAnswered(kind, state, anchor);
      return true;
    } catch (error) {
      if (error instanceof AnchorConflictError) {
        logAuditAlert(this.logger, 'audit.anchor.mismatch', anchor, { anchor: kind });
        state.found.push({
          code: 'audit.anchor.mismatch',
          epoch: head.epoch,
          chainSeq: head.chainSeq,
          auditLogId: null,
          observed: null,
        });
        this.sendAnswered(kind, state, anchor);
        return true;
      }
      const reason = error instanceof AnchorStoreUnavailableError ? error.reason : null;
      this.sendFailed(kind, state, anchor, reason);
      return false;
    }
  }

  /** The store answered. When nothing else fails, an outage is over. */
  private sendAnswered(kind: AnchorKind, state: MarketState, { marketId }: ChainAnchor): void {
    state.retryAt[kind] = null;
    state.anchorSent = true;
    if (!state.failing.delete(kind) || state.failing.size > 0) return;
    this.logger.log({ msg: 'audit.anchor.recovered', marketId });
    if (state.outageAlert !== null) {
      state.outageAlert = { at: state.outageAlert.at, current: false };
    }
  }

  /**
   * One alert per outage, not one for each send: again only a day later while it lasts, and for a
   * new outage at most once an hour, so a store that comes and goes does not flood either. Every
   * other failed send is a warning line.
   */
  private sendFailed(
    kind: AnchorKind,
    state: MarketState,
    anchor: ChainAnchor,
    reason: string | null,
  ): void {
    const now = this.clock.now();
    state.retryAt[kind] = now.add(ANCHOR_RETRY_EVERY);
    state.failing.add(kind);
    // Kept each time: one finding with one alert while it lasts (PA 8.1).
    state.found.push({ code: 'audit.anchor.failed', ...NO_PLACE });
    const last = state.outageAlert;
    const wait = last?.current === true ? ANCHOR_ALERT_AGAIN_AFTER : ANCHOR_ALERT_EVERY;
    const detail = { anchor: kind, ...(reason === null ? {} : { reason }) };
    if (last !== null && Temporal.Instant.compare(now, last.at.add(wait)) < 0) {
      this.logger.warn({ msg: 'audit.anchor.retry', marketId: anchor.marketId, ...detail });
      return;
    }
    state.outageAlert = { at: now, current: true };
    logAuditAlert(this.logger, 'audit.anchor.failed', anchor, detail);
  }

  /** One alert line about a place in the chain, kept for {@link SealerFindings} too. */
  private alertPlace(
    marketId: string,
    state: MarketState,
    code: AuditAlertCode,
    place: Omit<SealerFinding, 'code'>,
  ): void {
    const { epoch, chainSeq, auditLogId, observed } = place;
    logAuditAlert(this.logger, code, { marketId, epoch, chainSeq, auditLogId });
    state.found.push({ code, epoch, chainSeq, auditLogId, observed });
  }

  private stateOf(marketId: string): MarketState {
    let state = this.markets.get(marketId);
    if (state === undefined) {
      state = {
        catchUpUntil: this.clock.now().add(LAG_ALERT_AFTER),
        epoch: null,
        ...freshChain(),
        retryAt: { checkpoint: null, heartbeat: null },
        anchorSent: false,
        found: [],
        failing: new Set(),
        outageAlert: null,
      };
      this.markets.set(marketId, state);
    }
    return state;
  }
}
