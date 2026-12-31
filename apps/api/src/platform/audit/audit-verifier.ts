import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, MarketId, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import { logAuditAlert, type AuditAlertCode } from './audit-alerts';
import {
  LAG_ALERT_AFTER,
  LATE_SCAN_WINDOW,
  MAX_FINDINGS_PER_CODE,
  SETTLE_WINDOW,
  UNSEALED_SLICE,
  VERIFY_BATCH_SIZE,
  VERIFY_RUN_BUDGET_MS,
} from './audit-chain-policy';
import {
  chainEpochs,
  coverageOf,
  currentEpoch,
  genesisText,
  type ChainEpoch,
  type OpenedEpoch,
  type SealCoverage,
} from './audit-chain-epochs';
import {
  compareKeys,
  keyOf,
  type AuditChainStore,
  type CheckpointRecord,
  type SealKey,
  type SealRecord,
} from './audit-chain-store';
import {
  chainHashOf,
  chainHashText,
  hashAuditRow,
  KNOWN_HASH_VERSIONS,
  sameHash,
} from './audit-hash';
import {
  AnchorStoreUnavailableError,
  type AnchorReading,
  type AnchorSource,
  type ReadEpoch,
  type StoredAnchor,
  type StoredGeneses,
  type StoredGenesis,
} from './anchor-sink';

/** The far end of the uuid order: a key above every id at one instant. */
const MAX_UUID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';
/** The largest position a seal can have. */
const MAX_SEQ = 9_223_372_036_854_775_807n;

/** `full` from the start of the chain; `incremental` from the last checkpoint (PA 8). */
export type VerifyMode = 'full' | 'incremental';

/** One finding: a fixed code and a position, never row content (PA 8). */
export interface AuditFinding {
  readonly code: AuditAlertCode;
  readonly marketId: string;
  readonly epoch: number | null;
  readonly chainSeq: bigint | null;
  readonly auditLogId: string | null;
  /** The hash found there, so another change of the same place is another finding. */
  readonly observed: Uint8Array | null;
}

/** What one verification of one Market found. */
export interface VerifyReport {
  readonly marketId: string;
  readonly mode: VerifyMode;
  /** The head read once at the start; nothing past it was verified (Hassan L1). */
  readonly pinnedHead: bigint | null;
  /** The first `chain_seq` the walk verified (1 for a full run). */
  readonly fromSeq: bigint | null;
  readonly sealsChecked: number;
  /** Late seals met on the walk, each also an info line `audit.verify.late-seal` (Hassan L3). */
  readonly lateSeals: number;
  /** The findings listed: at most {@link MAX_FINDINGS_PER_CODE} of each code. */
  readonly findings: readonly AuditFinding[];
  /** Every finding counted per code, the ones not listed included (Mohammad 3, Hassan L2). */
  readonly findingTotals: Readonly<Partial<Record<AuditAlertCode, number>>>;
  /** Codes whose total is a lower bound: their read stopped at its limit. */
  readonly totalsAtLeast: readonly AuditAlertCode[];
  /**
   * How many of them say more than that rows were changed, deleted or added, or wait for the
   * worker. With none the stored chain is intact and sealing goes on, so there is nothing to recover from.
   */
  readonly chainFindings: number;
  /** Why the copy outside was not read to the end (the kind of error); null when it was. */
  readonly anchorsMissing: string | null;
  /** False when the budget ran out or the anchors could not be read (`audit.verify.incomplete`). */
  readonly complete: boolean;
  readonly epoch: number;
  /**
   * Whether the chain was held against its copy outside the server (check (f)): against all of it
   * (`read`), the last days of it (`recent`, an incremental run), or not to the end.
   */
  readonly outsideCopy: 'not-set-up' | 'read' | 'recent' | 'incomplete';
  /** The positions the outside copy named in the current epoch, and the highest of them. */
  readonly anchorsRead: number;
  readonly newestAnchor: bigint | null;
  /**
   * The seals of the current epoch that an anchor names and every link from the epoch's genesis up
   * to them holds. Only a full run looks for them; {@link AuditRecovery} chooses among them.
   */
  readonly proven: readonly ProvenSeal[];
  /** Every position the outside copy named and this run compared. */
  readonly anchorsHeld: readonly HeldAnchor[];
  /** The epochs before the current one, as a full run found them. */
  readonly closedEpochs: readonly ClosedEpochReport[];
}

/** A seal the outside copy vouches for, and the watermark there. */
export interface ProvenSeal {
  readonly chainSeq: bigint;
  readonly chainHash: Uint8Array;
  readonly hashVersion: number;
  readonly start: SealKey;
}

/** An anchor as it was held against the chain. */
export interface HeldAnchor {
  readonly chainSeq: bigint;
  /** By the outside store's clock; the start of time when it does not say. */
  readonly writtenAt: Temporal.Instant;
  readonly agrees: boolean;
}

export interface ClosedEpochReport {
  readonly epoch: number;
  /** Why the epoch after it was opened. */
  readonly reason: string;
  /** The last position that counts. */
  readonly upTo: bigint;
  /** The last position it held as it was closed. */
  readonly closedHead: bigint;
  /** Where the copy outside first disagreed with it: rows from there up are not proven. */
  readonly disputedFrom: bigint | null;
  /** Seals above `upTo`, kept as evidence: at least this many. */
  readonly rejected: number;
  /** Positions above it that the outside copy names: after a restore, what was lost. */
  readonly newestAnchor: bigint | null;
}

const START_OF_TIME = Temporal.Instant.fromEpochMilliseconds(0);

/** See {@link VerifyReport.chainFindings}. */
function chainFindingsOf(
  totals: ReadonlyMap<AuditAlertCode, number>,
  { explainedByRow, sealChanged }: Run['chain'],
): number {
  let count = sealChanged - explainedByRow;
  for (const [code, total] of totals) {
    if (!ROW_CODES.includes(code) && code !== 'audit.seal.lagging') count += total;
  }
  return count;
}

function outsideCopyOf(complete: boolean, mode: VerifyMode): VerifyReport['outsideCopy'] {
  if (!complete) return 'incomplete';
  return mode === 'full' ? 'read' : 'recent';
}

/** The state of the walk along one epoch's chain. */
interface Walk {
  /** The chain hash the next link must build on; null after a gap until re-synchronised. */
  prev: Uint8Array | null;
  expectedSeq: bigint;
  hashVersion: number;
  lastNonLate: SealKey | null;
  /** Whether everything since the epoch's genesis held together. */
  sound: boolean;
}

/** Where a walk of an epoch starts. */
function genesisWalk(epoch: ChainEpoch): Walk {
  return {
    prev: epoch.prev,
    expectedSeq: 1n,
    hashVersion: epoch.hashVersion,
    lastNonLate: epoch.start,
    sound: true,
  };
}

/** One run: what every part of it needs. */
interface Run {
  readonly market: MarketContext;
  readonly find: Find;
  readonly overBudget: () => boolean;
  readonly settledUntil: Temporal.Instant;
  /** Counted over every epoch the run walks. */
  readonly tally: { sealsChecked: number; lateSeals: number };
  /**
   * What the codes alone do not tell (see {@link chainFindingsOf}): other findings that a changed
   * row explains, and row findings in which the seal itself was changed.
   */
  readonly chain: { explainedByRow: number; sealChanged: number };
}

/** Findings about rows: none of them stops the sealer, and no new epoch mends them. */
const ROW_CODES: readonly AuditAlertCode[] = [
  'audit.row.mismatch',
  'audit.row.missing',
  'audit.row.noncanonical',
  'audit.row.unsealed',
  'audit.row.future',
  'audit.row.out-of-range',
  'audit.seal.time-mismatch',
];

/** What a walk covered. */
interface Walked {
  readonly complete: boolean;
  /** The highest position it covered. */
  readonly to: bigint;
  readonly proven: readonly ProvenSeal[];
  /** The positions at which the anchor and the seal say the same. */
  readonly agreed: ReadonlySet<bigint>;
}

type Find = (
  code: AuditAlertCode,
  chainSeq: bigint | null,
  auditLogId: string | null,
  observed?: Uint8Array | null,
  findingEpoch?: number | null,
) => void;

/**
 * The verifier of docs/design/domain/platform-audit.md 8 (`platform.audit-verify`, and the
 * operator command `audit-verify`). It reads only, as the system actor, in read-only units
 * (ADR-0025) and in batches; it is logged, not audited. It never trusts a stored hash: every
 * `row_hash` and `chain_hash` is recomputed from the rows read back.
 *
 * - **Pinned head** (Hassan L1): the anchors are read first, then the head of the current
 *   epoch, once; the walk stops at that head however the chain grows meanwhile.
 * - **Epochs** (PA 9.1): every run holds each opened epoch against its genesis checkpoint and its
 *   copy outside (`audit.epoch.mismatch`). A full run also walks every closed epoch up to the seal
 *   the next one continues from. What lies above that seal counts for nothing: it is listed as
 *   `audit.seal.rejected-row`, not found again on every run.
 * - (a) `chain_seq` runs 1..head with no gap (`audit.chain.gap`); a seal in an epoch above the
 *   current one is `audit.seal.unknown-epoch` (F12), a checkpoint `audit.checkpoint.mismatch`.
 * - (b) every link recomputes from its predecessor (`audit.chain.broken`). After a finding the
 *   walk re-synchronises on the stored chain hash, so a break is reported where it is and the
 *   later links are still checked (a changed `chain_hash` breaks its own link and the next).
 * - (c) every `row_hash` matches its row as read (`audit.row.mismatch`); the fallback form is
 *   chosen only by whether `canonicalJson` refuses the row (Hassan N1 c), so a row that
 *   canonicalises but carries a fallback-style hash is a mismatch.
 * - (d) every row at or below `min(watermark, now - S)` has a seal that counts
 *   (`audit.row.unsealed`), in one-day slices that skip empty days; a seal whose row is gone is
 *   `audit.row.missing` (rows are read by id, Mohammad E1). A watermark later than `now - S`
 *   is `audit.seal.watermark-future` here too (Hassan M3).
 * - (e) every checkpoint matches the chain at its `chain_seq`, and none lies above the head
 *   (`audit.checkpoint.mismatch`).
 * - (f) with a bound `AnchorSource`: the head is at or past every anchor, the chain hash at
 *   each anchor equals it, and every version of an anchor key is identical and undamaged
 *   (`audit.anchor.mismatch`). An hourly run reads the recent anchors, also the ones below its
 *   starting checkpoint. Anchors that cannot be read are `audit.anchor.unreadable` and leave
 *   the run incomplete; the ones that were read are still compared.
 * - (g) `audit_occurred_at` equals the row's `occurred_at` (`audit.seal.time-mismatch`).
 * - (h) non-late seals strictly ascend in `(occurred_at, id)`, and every late seal lies below
 *   the non-late seal before it (`audit.seal.out-of-order`); every late seal is reported each
 *   run as an info line (Hassan L3).
 * - (i) `hash_version` is known and never goes down (`audit.seal.hash-version`).
 * - (j) no row is later than `now + S` (`audit.row.future`); no time column of the chain
 *   tables is outside AUDIT_TIME_RANGE (`audit.row.out-of-range`, `audit.seal.out-of-range`,
 *   `audit.checkpoint.out-of-range`; Hassan M1).
 * - (k) numbers in `before` and `after` are safe integers (`audit.row.noncanonical`, also for
 *   every row hashed with the fallback).
 * - (l) no settled row above the watermark waits longer than 15 minutes for its seal
 *   (`audit.seal.lagging`): a sealer that does not run cannot say so itself.
 *
 * Each finding is one error-level line marked for alerting; it changes nothing. At most
 * {@link MAX_FINDINGS_PER_CODE} lines per code, then one line with the number suppressed; the
 * report counts them all. Past its budget the run stops with `audit.verify.incomplete`.
 */
export class AuditVerifier {
  private readonly logger = new Logger('AuditVerifier');

  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditChainStore,
    private readonly clock: Clock,
    private readonly anchorSource: AnchorSource | null = null,
  ) {}

  /** Whether a copy outside the database is set up, so that a full run compares with it. */
  get readsOutsideCopy(): boolean {
    return this.anchorSource !== null;
  }

  /** `onFinding` gets every listed finding as it is met, so an error later on does not lose it. */
  async verify(
    context: CallContext,
    mode: VerifyMode,
    onFinding?: (finding: AuditFinding) => void,
  ): Promise<VerifyReport> {
    const market = context.market;
    const marketId = market.marketId;
    const deadline = this.clock.now().add({ milliseconds: VERIFY_RUN_BUDGET_MS });
    const overBudget = () => Temporal.Instant.compare(this.clock.now(), deadline) >= 0;
    // The anchors first, then the head: an anchor is written only after its seal committed,
    // so every anchor read before the head is at or below it unless the tail was cut.
    // Anchors that cannot be read never hide a finding: the ones read are compared, the other
    // checks run, and the run is not complete.
    const { epochs, reading, geneses, genesesMissing } = await this.epochsAndAnchors(market, mode);
    const current = currentEpoch(epochs);
    const epoch = current.number;
    const findings: AuditFinding[] = [];
    const totals = new Map<AuditAlertCode, number>();
    const atLeast = new Set<AuditAlertCode>();
    const find: Find = (code, chainSeq, auditLogId, observed = null, findingEpoch = epoch) => {
      const count = (totals.get(code) ?? 0) + 1;
      totals.set(code, count);
      if (count > MAX_FINDINGS_PER_CODE) return;
      const finding = { code, marketId, epoch: findingEpoch, chainSeq, auditLogId, observed };
      findings.push(finding);
      logAuditAlert(this.logger, code, finding);
      onFinding?.(finding);
    };
    /** Reports a bounded read's results; a full read means the total is a lower bound. */
    const findAll = <T>(code: AuditAlertCode, items: readonly T[], each: (item: T) => void) => {
      for (const item of items) each(item);
      if (items.length >= MAX_FINDINGS_PER_CODE) atLeast.add(code);
    };
    let complete: boolean;
    const { anchors } = reading;
    // The same for the newest checkpoint row: read before the head, it is at or below it.
    const topCheckpoint = await this.read(market, () => this.store.latestCheckpoint(market, epoch));
    const now = this.clock.now();
    const settledUntil = now.subtract(SETTLE_WINDOW);
    const pinned = await this.read(market, async () => {
      const [head] = await this.store.lastSeals(market, epoch, 1);
      return head ?? null;
    });
    const tally = { sealsChecked: 0, lateSeals: 0 };
    const chain = { explainedByRow: 0, sealChanged: 0 };
    const run: Run = { market, find, overBudget, settledUntil, tally, chain };
    const sealed = await this.read(market, () => this.store.watermark(market, epoch));
    const watermark: SealKey | null =
      current.start !== null && (sealed === null || compareKeys(sealed, current.start) < 0)
        ? current.start
        : sealed;
    // A chain with no anchor at all was compared with nothing: another bucket, or a sealer that
    // never sent one.
    let missing =
      reading.missing ??
      genesesMissing ??
      (this.anchorSource !== null && pinned !== null && anchors.length === 0 ? 'NoAnchors' : null);
    if (missing !== null) {
      logAuditAlert(
        this.logger,
        'audit.anchor.unreadable',
        { marketId, epoch },
        { reason: missing },
      );
    }

    // (a) Seals of an epoch nobody opened.
    const foreign = await this.read(market, () =>
      this.store.sealsOfEpochsBetween(market, epoch, null, MAX_FINDINGS_PER_CODE),
    );
    findAll('audit.seal.unknown-epoch', foreign, (seal) =>
      find('audit.seal.unknown-epoch', seal.chainSeq, seal.auditLogId, seal.chainHash, seal.epoch),
    );

    const strayCheckpoints = await this.read(market, () =>
      this.store.checkpointsAboveEpoch(market, epoch, MAX_FINDINGS_PER_CODE),
    );
    findAll('audit.checkpoint.mismatch', strayCheckpoints, (checkpoint) =>
      find(
        'audit.checkpoint.mismatch',
        checkpoint.chainSeq,
        null,
        checkpoint.chainHash,
        checkpoint.epoch,
      ),
    );

    await this.geneses(run, epochs, geneses);

    // A watermark the sealer would stop at (PA 7.1 step 2): (d) never looks above now - S.
    if (sealed !== null && Temporal.Instant.compare(sealed.occurredAt, settledUntil) > 0) {
      find('audit.seal.watermark-future', sealed.chainSeq, sealed.auditLogId);
    }

    // (l) Rows the sealer left waiting. It says so itself, but not when it does not run at all.
    const [waiting] = await this.read(market, () =>
      this.store.rowsAbove(market, watermark, settledUntil, 1),
    );
    if (
      waiting !== undefined &&
      Temporal.Instant.compare(waiting.occurredAt.add(LAG_ALERT_AFTER), now) < 0
    ) {
      find('audit.seal.lagging', null, waiting.id);
    }

    // Position 0 is the genesis of a later epoch, checked above.
    if (topCheckpoint !== null && topCheckpoint.chainSeq > (pinned?.chainSeq ?? 0n)) {
      find('audit.checkpoint.mismatch', topCheckpoint.chainSeq, null, topCheckpoint.chainHash);
    }

    // The starting point of the walk.
    const walk = genesisWalk(current);
    let fromSeq: bigint | null = pinned === null ? null : 1n;
    let start: SealRecord | null = null;
    if (mode === 'incremental' && pinned !== null) {
      const checkpoint = await this.read(market, () =>
        this.store.latestCheckpoint(market, epoch, pinned.chainSeq),
      );
      if (checkpoint !== null && checkpoint.chainSeq > 0n) {
        const [seal] = await this.read(market, () =>
          this.store.sealsBetween(market, epoch, checkpoint.chainSeq, checkpoint.chainSeq, 1),
        );
        if (seal === undefined) {
          find('audit.chain.gap', checkpoint.chainSeq, null);
        } else if (
          !sameHash(seal.seal.chainHash, checkpoint.chainHash) ||
          seal.seal.hashVersion !== checkpoint.hashVersion
        ) {
          find(
            'audit.checkpoint.mismatch',
            checkpoint.chainSeq,
            seal.seal.auditLogId,
            checkpoint.chainHash,
          );
        } else {
          start = seal.seal;
        }
        if (start !== null) {
          walk.prev = checkpoint.chainHash;
          walk.expectedSeq = checkpoint.chainSeq + 1n;
          walk.hashVersion = start.hashVersion;
          walk.lastNonLate = start.late ? null : keyOfSeal(start);
          fromSeq = walk.expectedSeq;
        }
      }
    }

    // (b), (c), (e), (f) at each seal, (g), (h), (i), (k), up to the pinned head.
    const headSeq = pinned?.chainSeq ?? 0n;
    const { positioned: anchorsBySeq } = positionsOf(anchors, headSeq, find);
    for (const { chainSeq, versions, damaged } of anchors) {
      // Beyond the head: a cut tail, or a chain recomputed below an anchor.
      if (chainSeq !== null && chainSeq > headSeq) find('audit.anchor.mismatch', chainSeq, null);
      // An object that names no position. (Of a closed epoch it is the same one again.)
      else if (chainSeq === null && (damaged === true || versions.length > 1)) {
        find('audit.anchor.mismatch', null, null);
      }
    }
    const walked = await this.walk(run, epoch, walk, headSeq, anchorsBySeq);
    complete = walked.complete;
    const walkedTo = walked.to;
    for (const [chainSeq, anchor] of anchorsBySeq) {
      // Above the walk was not checked.
      if (fromSeq === null) continue;
      if (chainSeq >= fromSeq) {
        if (chainSeq <= walkedTo) find('audit.anchor.mismatch', chainSeq, null);
        continue;
      }
      // Below the walk (an incremental run): the walk began at a checkpoint row, which the
      // database owner can rewrite with the chain, so the stored seal is held against the anchor.
      if (overBudget()) {
        complete = false;
        break;
      }
      const [stored] = await this.read(market, () =>
        this.store.sealsBetween(market, epoch, chainSeq, chainSeq, 1),
      );
      if (stored === undefined || anchor.versions[0] !== chainHashText(stored.seal.chainHash)) {
        find('audit.anchor.mismatch', chainSeq, null);
      }
    }

    // (d) every settled row at or below the watermark has a seal that counts.
    if (complete && watermark !== null) {
      const upTo: SealKey =
        Temporal.Instant.compare(watermark.occurredAt, settledUntil) <= 0
          ? watermark
          : { occurredAt: settledUntil, auditLogId: MAX_UUID };
      complete = await this.unsealed(run, coverageOf(epochs), mode, start, upTo);
    }

    // The closed epochs, the newest first. An hourly run leaves them to the full one.
    const closedEpochs: ClosedEpochReport[] = [];
    for (let index = epochs.length - 2; mode === 'full' && index >= 0; index -= 1) {
      if (overBudget()) {
        complete = false;
        break;
      }
      const closed = await this.closedEpoch(run, epochs[index]!, epochs[index + 1]!.opened!, epoch);
      closedEpochs.push(closed.report);
      complete &&= closed.complete;
      if (closed.missing !== null && missing === null) {
        missing = closed.missing;
        logAuditAlert(
          this.logger,
          'audit.anchor.unreadable',
          { marketId, epoch: closed.report.epoch },
          { reason: missing },
        );
      }
    }

    // (j) no row later than now + S, and no time out of range: (d) would never judge them.
    const future = await this.read(market, () =>
      this.store.rowsAfter(market, now.add(SETTLE_WINDOW), MAX_FINDINGS_PER_CODE),
    );
    findAll('audit.row.future', future, (row) =>
      find('audit.row.future', null, row.id, null, null),
    );
    const rowsOut = await this.read(market, () =>
      this.store.rowsOutOfRange(market, MAX_FINDINGS_PER_CODE),
    );
    findAll('audit.row.out-of-range', rowsOut, (id) =>
      find('audit.row.out-of-range', null, id, null, null),
    );
    // An incremental run looks from its walk's start up and in the unknown epochs (Mojtaba D1).
    const sealsOut = await this.read(market, () =>
      this.store.sealsOutOfRange(
        market,
        MAX_FINDINGS_PER_CODE,
        mode === 'full' ? { mode } : { mode, epoch, fromSeq: fromSeq ?? 1n, maxKnownEpoch: epoch },
      ),
    );
    findAll('audit.seal.out-of-range', sealsOut, (seal) => {
      if (counts(epochs, seal)) {
        find('audit.seal.out-of-range', seal.chainSeq, seal.auditLogId, null, seal.epoch);
      }
    });
    const checkpointsOut = await this.read(market, () =>
      this.store.checkpointsOutOfRange(market, MAX_FINDINGS_PER_CODE),
    );
    findAll('audit.checkpoint.out-of-range', checkpointsOut, (checkpoint) => {
      if (counts(epochs, checkpoint)) {
        find('audit.checkpoint.out-of-range', checkpoint.chainSeq, null, null, checkpoint.epoch);
      }
    });

    // One line per code whose findings were not all listed.
    for (const [code, total] of totals) {
      if (total > MAX_FINDINGS_PER_CODE) {
        logAuditAlert(
          this.logger,
          code,
          { marketId, epoch },
          {
            suppressed: total - MAX_FINDINGS_PER_CODE,
          },
        );
      }
    }
    complete &&= missing === null;
    if (!complete) {
      logAuditAlert(this.logger, 'audit.verify.incomplete', {
        marketId,
        epoch,
        chainSeq: walkedTo > 0n ? walkedTo : null,
      });
    }

    const positions = anchors.flatMap(({ chainSeq }) => (chainSeq === null ? [] : [chainSeq]));
    const findingTotals = Object.fromEntries(totals) as Partial<Record<AuditAlertCode, number>>;
    const report: VerifyReport = {
      marketId,
      mode,
      pinnedHead: pinned?.chainSeq ?? null,
      fromSeq,
      ...tally,
      findings,
      findingTotals,
      totalsAtLeast: [...atLeast],
      chainFindings: chainFindingsOf(totals, chain),
      anchorsMissing: missing,
      complete,
      epoch,
      outsideCopy: this.anchorSource === null ? 'not-set-up' : outsideCopyOf(complete, mode),
      anchorsRead: positions.length,
      newestAnchor: positions.reduce<bigint | null>(
        (newest, chainSeq) => (newest === null || chainSeq > newest ? chainSeq : newest),
        null,
      ),
      proven: walked.proven,
      anchorsHeld: anchors.flatMap(({ chainSeq, writtenAt }) =>
        chainSeq === null || (chainSeq > walkedTo && chainSeq <= headSeq)
          ? []
          : [
              {
                chainSeq,
                writtenAt: writtenAt ?? START_OF_TIME,
                agrees: walked.agreed.has(chainSeq),
              },
            ],
      ),
      closedEpochs,
    };
    this.logger.log({
      msg: 'audit.verify.done',
      marketId,
      mode,
      pinnedHead: report.pinnedHead === null ? null : String(report.pinnedHead),
      epoch,
      ...tally,
      findings: findings.length,
      findingTotals,
      totalsAtLeast: report.totalsAtLeast,
      complete,
      correlationId: context.correlationId,
    });
    return report;
  }

  /**
   * (b), (c), (e), (f) at each seal, (g), (h), (i), (k), from where `walk` stands up to `upTo`. It
   * takes out of `anchorsBySeq` the anchors it held against a seal.
   */
  private async walk(
    run: Run,
    epoch: number,
    walk: Walk,
    upTo: bigint,
    anchorsBySeq: Map<bigint, StoredAnchor>,
  ): Promise<Walked> {
    const { market, find, overBudget } = run;
    const fromGenesis = walk.expectedSeq === 1n;
    let complete = true;
    const proven: ProvenSeal[] = [];
    const agreed = new Set<bigint>();
    /** The highest `chain_seq` the walk covered; checkpoints and anchors above it were not. */
    let walkedTo = walk.expectedSeq - 1n;
    if (walk.expectedSeq <= upTo) {
      const checkpoints = new Map<bigint, CheckpointRecord>();
      for (const checkpoint of await this.read(market, () =>
        this.store.checkpointsBetween(market, epoch, walk.expectedSeq, upTo),
      )) {
        checkpoints.set(checkpoint.chainSeq, checkpoint);
      }
      let next = walk.expectedSeq;
      while (next <= upTo) {
        if (overBudget()) {
          complete = false;
          break;
        }
        const to =
          next + BigInt(VERIFY_BATCH_SIZE) - 1n < upTo
            ? next + BigInt(VERIFY_BATCH_SIZE) - 1n
            : upTo;
        const batch = await this.read(market, () =>
          this.store.sealsBetween(market, epoch, next, to, VERIFY_BATCH_SIZE),
        );
        for (const { seal, row } of batch) {
          if (seal.chainSeq > walk.expectedSeq) {
            find('audit.chain.gap', walk.expectedSeq, null);
            walk.prev = null;
            walk.sound = false;
          }
          walk.expectedSeq = seal.chainSeq + 1n;
          run.tally.sealsChecked += 1;

          // (i) a known version, never going down.
          if (
            !KNOWN_HASH_VERSIONS.includes(seal.hashVersion) ||
            seal.hashVersion < walk.hashVersion
          ) {
            find('audit.seal.hash-version', seal.chainSeq, seal.auditLogId, seal.chainHash);
            walk.sound = false;
          }
          walk.hashVersion = Math.max(walk.hashVersion, seal.hashVersion);

          // (c), (g), (k): the row as read back.
          let rowHash = seal.rowHash;
          let rowMismatch = false;
          /** The row was changed, and the stored chain is whole here all the same. */
          let onlyRow = false;
          if (row === null) {
            find('audit.row.missing', seal.chainSeq, seal.auditLogId);
          } else {
            if (row.occurredAt.epochNanoseconds !== seal.auditOccurredAt.epochNanoseconds) {
              find('audit.seal.time-mismatch', seal.chainSeq, seal.auditLogId);
            }
            const recomputed = hashAuditRow(row);
            rowHash = recomputed.hash;
            if (!sameHash(recomputed.hash, seal.rowHash)) {
              rowMismatch = true;
              find('audit.row.mismatch', seal.chainSeq, seal.auditLogId, recomputed.hash);
            }
            if (!recomputed.canonical) {
              find('audit.row.noncanonical', seal.chainSeq, seal.auditLogId, recomputed.hash);
            }
          }

          // (b) the link, from the predecessor's chain hash and the recomputed row hash.
          let expected: Uint8Array | null = null;
          const prev = walk.prev;
          if (prev !== null) {
            expected = this.link(seal, prev, rowHash);
            const viaStored = rowMismatch ? this.link(seal, prev, seal.rowHash) : null;
            onlyRow = viaStored !== null && sameHash(viaStored, seal.chainHash);
            if (expected === null || !sameHash(expected, seal.chainHash)) {
              // A row already reported as edited is not reported twice when its stored row
              // hash still links: the stored chain is intact, the row is not.
              if (!onlyRow) {
                find('audit.chain.broken', seal.chainSeq, seal.auditLogId, seal.chainHash);
                walk.sound = false;
              }
            } else if (rowMismatch) {
              // The row is right and the hash in its seal was changed. At the head the sealer, which
              // links by the stored one, stops there.
              run.chain.sealChanged += 1;
            }
          }
          if (seal.chainSeq === 1n && seal.late && walk.lastNonLate === null) {
            find('audit.chain.broken', seal.chainSeq, seal.auditLogId, seal.chainHash);
            walk.sound = false;
          }
          // Re-synchronise on the stored hash, so a break is reported where it is.
          walk.prev = seal.chainHash;

          // (h) non-late seals strictly ascend in (occurred_at, id); a late seal lies below the
          // non-late seal before it, since the sealer seals late rows below its watermark.
          const key = keyOfSeal(seal);
          if (seal.late) {
            run.tally.lateSeals += 1;
            if (run.tally.lateSeals <= MAX_FINDINGS_PER_CODE) {
              this.logger.log({
                msg: 'audit.verify.late-seal',
                marketId: market.marketId,
                epoch: seal.epoch,
                chainSeq: String(seal.chainSeq),
                auditLogId: seal.auditLogId,
              });
            }
            if (walk.lastNonLate !== null && compareKeys(key, walk.lastNonLate) >= 0) {
              find('audit.seal.out-of-order', seal.chainSeq, seal.auditLogId);
              walk.sound = false;
            }
          } else {
            if (walk.lastNonLate !== null && compareKeys(key, walk.lastNonLate) <= 0) {
              find('audit.seal.out-of-order', seal.chainSeq, seal.auditLogId);
              walk.sound = false;
            }
            walk.lastNonLate = key;
          }

          // (e) and (f): what the chain says at this position, recomputed when it links.
          const atSeq = expected !== null && sameHash(expected, seal.chainHash) ? expected : null;
          const checkpoint = checkpoints.get(seal.chainSeq);
          if (
            checkpoint !== undefined &&
            (atSeq === null ||
              !sameHash(checkpoint.chainHash, atSeq) ||
              checkpoint.hashVersion !== seal.hashVersion)
          ) {
            find('audit.checkpoint.mismatch', seal.chainSeq, seal.auditLogId, checkpoint.chainHash);
            if (
              onlyRow &&
              sameHash(checkpoint.chainHash, seal.chainHash) &&
              checkpoint.hashVersion === seal.hashVersion
            ) {
              run.chain.explainedByRow += 1;
            }
          }
          checkpoints.delete(seal.chainSeq);
          // Differing versions of one key were reported above; here the first is compared.
          const anchor = anchorsBySeq.get(seal.chainSeq);
          const agrees =
            anchor !== undefined &&
            anchor.damaged !== true &&
            new Set(anchor.versions).size === 1 &&
            anchor.versions[0] === chainHashText(seal.chainHash);
          if (
            anchor !== undefined &&
            (atSeq === null || anchor.versions[0] !== chainHashText(atSeq))
          ) {
            // Without the audit id, as the sealer names it: one problem, one finding (8.1).
            find('audit.anchor.mismatch', seal.chainSeq, null);
            if (onlyRow && agrees) run.chain.explainedByRow += 1;
          }
          if (agrees) agreed.add(seal.chainSeq);
          // An edited row does not stop this: its stored hash still links, and it stays a finding.
          if (
            agrees &&
            walk.sound &&
            walk.lastNonLate !== null &&
            Temporal.Instant.compare(walk.lastNonLate.occurredAt, run.settledUntil) <= 0
          ) {
            const { chainSeq, chainHash, hashVersion } = seal;
            proven.push({ chainSeq, chainHash, hashVersion, start: walk.lastNonLate });
          }
          anchorsBySeq.delete(seal.chainSeq);
        }
        if (walk.expectedSeq <= to) {
          // The range ended early: the seals up to `to` are missing.
          find('audit.chain.gap', walk.expectedSeq, null);
          walk.prev = null;
          walk.sound = false;
          walk.expectedSeq = to + 1n;
        }
        walkedTo = to;
        next = to + 1n;
      }
      // Checkpoints at walked positions with no seal (a gap) do not match the chain.
      for (const checkpoint of checkpoints.values()) {
        if (checkpoint.chainSeq <= walkedTo) {
          find('audit.checkpoint.mismatch', checkpoint.chainSeq, null, checkpoint.chainHash);
        }
      }
    }
    // A walk that began at a checkpoint row says nothing about what is below it.
    return { complete, to: walkedTo, proven: fromGenesis ? proven : [], agreed };
  }

  /**
   * Each opened epoch against its genesis checkpoint and its copy outside, and that copy against
   * the epochs: one that is open there and not here was taken out of this database.
   */
  private async geneses(
    { market, find }: Run,
    epochs: readonly ChainEpoch[],
    outside: StoredGeneses | null,
  ): Promise<void> {
    const mismatch = (epoch: number | null, observed: Uint8Array | null = null) =>
      find('audit.epoch.mismatch', null, null, observed, epoch);
    for (const [index, { number, opened, prev }] of epochs.entries()) {
      if (opened === null) continue;
      const [checkpoint] = await this.read(market, () =>
        this.store.checkpointsBetween(market, number, 0n, 0n),
      );
      const stored = outside?.byEpoch.get(number);
      if (
        opened.genesis.epoch !== epochs[index - 1]!.number ||
        checkpoint === undefined ||
        !sameHash(checkpoint.chainHash, prev) ||
        checkpoint.hashVersion !== opened.genesis.hashVersion ||
        (outside !== null && !isCopyOf(market.marketId, opened, stored))
      ) {
        mismatch(number, prev);
      }
    }
    if (outside === null) return;
    // A number that was jumped over belongs to a database that was replaced by an older backup.
    for (const number of outside.byEpoch.keys()) {
      if (number > currentEpoch(epochs).number) mismatch(number);
    }
    if (outside.stray) mismatch(null);
  }

  /**
   * A closed epoch, up to the seal its successor continues from: the same checks as the current
   * one, and that the successor names what is there. What lies above is listed, never judged.
   */
  private async closedEpoch(
    run: Run,
    epoch: ChainEpoch,
    next: OpenedEpoch,
    newest: number,
  ): Promise<{ complete: boolean; missing: string | null; report: ClosedEpochReport }> {
    const { market, find } = run;
    const { marketId } = market;
    const upTo = next.genesis.chainSeq;
    const findHere: Find = (code, chainSeq, auditLogId, observed) =>
      find(code, chainSeq, auditLogId, observed, epoch.number);
    const reading = await this.anchorsOf(marketId, { number: epoch.number, newest }, 'full');
    const { positioned, newestAnchor } = positionsOf(reading.anchors, upTo, findHere);
    const walk = genesisWalk(epoch);
    const walked = await this.walk(
      { ...run, find: findHere },
      epoch.number,
      walk,
      upTo,
      positioned,
    );
    if (walked.complete) {
      for (const chainSeq of positioned.keys()) findHere('audit.anchor.mismatch', chainSeq, null);
      if (
        walk.prev === null ||
        !sameHash(walk.prev, next.genesis.chainHash) ||
        walk.hashVersion !== next.genesis.hashVersion ||
        walk.lastNonLate === null ||
        compareKeys(walk.lastNonLate, next.start) !== 0
      ) {
        find('audit.epoch.mismatch', null, null, next.genesis.chainHash, next.epoch);
      }
    }
    const above = await this.read(market, () =>
      this.store.sealsBetween(market, epoch.number, upTo + 1n, MAX_SEQ, MAX_FINDINGS_PER_CODE),
    );
    // Seals in the numbers between the two epochs, which were jumped over.
    const between =
      next.epoch === epoch.number + 1
        ? []
        : await this.read(market, () =>
            this.store.sealsOfEpochsBetween(
              market,
              epoch.number,
              next.epoch,
              MAX_FINDINGS_PER_CODE,
            ),
          );
    const rejected = [...above.map(({ seal }) => seal), ...between];
    for (const seal of rejected) {
      this.logger.log({
        msg: 'audit.seal.rejected-row',
        marketId,
        epoch: seal.epoch,
        chainSeq: String(seal.chainSeq),
        auditLogId: seal.auditLogId,
      });
    }
    this.logger.log({
      msg: 'audit.verify.closed-epoch',
      marketId,
      epoch: epoch.number,
      reason: next.reason,
      upTo: String(upTo),
      closedHead: String(next.closedHead),
      disputedFrom: next.disputedFrom === null ? null : String(next.disputedFrom),
      rejected: rejected.length,
      newestAnchor: newestAnchor === null ? null : String(newestAnchor),
    });
    return {
      complete: walked.complete,
      // No anchor of it at all is right in a new bucket (runbook audit-anchor.md 8): the copy of the
      // next epoch's genesis, compared above, vouches for everything up to `upTo`.
      missing: reading.missing,
      report: {
        epoch: epoch.number,
        reason: next.reason,
        upTo,
        closedHead: next.closedHead,
        disputedFrom: next.disputedFrom,
        rejected: rejected.length,
        newestAnchor,
      },
    };
  }

  /**
   * The epochs and the anchors of the current one, as of one moment: an epoch that is opened while
   * the anchors are read starts this again.
   */
  private async epochsAndAnchors(market: MarketContext, mode: VerifyMode) {
    const epochsNow = async () =>
      chainEpochs(await this.read(market, () => this.store.openedEpochs(market)));
    let epochs = await epochsNow();
    for (;;) {
      const { number } = currentEpoch(epochs);
      const reading = await this.anchorsOf(market.marketId, { number, newest: number }, mode);
      let geneses: StoredGeneses | null = null;
      let genesesMissing: string | null = null;
      if (this.anchorSource !== null) {
        try {
          geneses = await this.anchorSource.geneses(market.marketId);
        } catch (error) {
          genesesMissing = error instanceof AnchorStoreUnavailableError ? error.reason : 'Unknown';
        }
      }
      const after = await epochsNow();
      if (after.length === epochs.length) return { epochs, reading, geneses, genesesMissing };
      epochs = after;
    }
  }

  private async anchorsOf(
    marketId: MarketId,
    epoch: ReadEpoch,
    mode: VerifyMode,
  ): Promise<AnchorReading> {
    if (this.anchorSource === null) return { anchors: [], missing: null };
    try {
      return await this.anchorSource.anchors(marketId, epoch, mode === 'full' ? 'all' : 'recent');
    } catch {
      return { anchors: [], missing: 'Unknown' };
    }
  }

  /** The chain hash a seal must carry on `prev` with `rowHash`; null for an unusable seal. */
  private link(seal: SealRecord, prev: Uint8Array, rowHash: Uint8Array): Uint8Array | null {
    try {
      return chainHashOf({
        hashVersion: seal.hashVersion,
        epoch: seal.epoch,
        prev,
        chainSeq: seal.chainSeq,
        late: seal.late,
        rowHash,
      });
    } catch {
      return null;
    }
  }

  /**
   * Check (d), in one-day slices up to `upTo`: from the oldest row (full), or from
   * `LATE_SCAN_WINDOW` below the start checkpoint's seal (incremental), so a row the late-row
   * scan could still seal is judged (Mohammad 5). After each slice the next starts at the
   * next row's day, so empty days cost nothing (Hassan M3). False when the budget ran out.
   */
  private async unsealed(
    { market, find, overBudget }: Run,
    sealedIn: readonly SealCoverage[],
    mode: VerifyMode,
    start: SealRecord | null,
    upTo: SealKey,
  ): Promise<boolean> {
    let from: Temporal.Instant | null;
    if (mode === 'incremental' && start !== null) {
      from = start.auditOccurredAt.subtract(LATE_SCAN_WINDOW);
    } else {
      from = await this.read(market, () => this.store.earliestRowTime(market));
    }
    while (from !== null && Temporal.Instant.compare(from, upTo.occurredAt) <= 0) {
      if (overBudget()) return false;
      const sliceEnd = from.add(UNSEALED_SLICE);
      const sliceUpTo: SealKey =
        Temporal.Instant.compare(sliceEnd, upTo.occurredAt) > 0
          ? upTo
          : // The slice's end, just before the next slice's first instant.
            { occurredAt: sliceEnd.subtract({ milliseconds: 1 }), auditLogId: MAX_UUID };
      const sliceFrom = from;
      let after: SealKey | undefined;
      for (;;) {
        const rows = await this.read(market, () =>
          this.store.unsealedRows(market, sealedIn, sliceFrom, sliceUpTo, VERIFY_BATCH_SIZE, after),
        );
        for (const row of rows) find('audit.row.unsealed', null, row.id);
        if (rows.length < VERIFY_BATCH_SIZE) break;
        after = keyOf(rows[rows.length - 1]!);
      }
      // The next slice starts at the next row at or after this slice's end.
      from = await this.read(market, () => this.store.nextRowTime(market, sliceEnd));
    }
    return true;
  }

  /** One read-only unit (ADR-0025): no transaction, never retried. */
  private async read<T>(market: MarketContext, work: () => Promise<T>): Promise<T> {
    const result: Result<T, never> = await this.unitOfWork.run(
      market,
      async () => ok(await work()),
      { readOnly: true },
    );
    if (!result.ok) throw new Error('AuditVerifier: a read unit returned err');
    return result.value;
  }
}

function keyOfSeal(seal: SealRecord): SealKey {
  return { occurredAt: seal.auditOccurredAt, auditLogId: seal.auditLogId };
}

/** The anchors up to `upTo` by position, and the newest one above it. */
function positionsOf(anchors: readonly StoredAnchor[], upTo: bigint, find: Find) {
  const positioned = new Map<bigint, StoredAnchor>();
  let newestAnchor: bigint | null = null;
  for (const anchor of anchors) {
    const { chainSeq } = anchor;
    if (chainSeq === null) continue;
    if (chainSeq > upTo) {
      if (newestAnchor === null || chainSeq > newestAnchor) newestAnchor = chainSeq;
      continue;
    }
    if (anchor.damaged === true || new Set(anchor.versions).size > 1) {
      find('audit.anchor.mismatch', chainSeq, null);
    }
    if (anchor.versions.length > 0) positioned.set(chainSeq, anchor);
  }
  return { positioned, newestAnchor };
}

/** Whether what is stored at a position counts, or is only kept as evidence. */
function counts(
  epochs: readonly ChainEpoch[],
  { epoch, chainSeq }: { readonly epoch: number; readonly chainSeq: bigint },
): boolean {
  if (epoch > currentEpoch(epochs).number) return true;
  const known = epochs.find(({ number }) => number === epoch);
  return known !== undefined && (known.upTo === null || chainSeq <= known.upTo);
}

/** Whether the copy outside is this epoch and nothing else. */
function isCopyOf(marketId: string, opened: OpenedEpoch, stored: StoredGenesis | undefined) {
  if (stored === undefined || stored.damaged || stored.texts.length === 0) return false;
  const text = genesisText(marketId, opened);
  return stored.texts.every((version) => version === text);
}
