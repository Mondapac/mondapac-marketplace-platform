import { err, ok } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { AnchorSink, AnchorSource, StoredGeneses } from './anchor-sink';
import type { AuditAlertCode } from './audit-alerts';
import {
  chainEpochs,
  currentEpoch,
  genesisText,
  EPOCH_REACH,
  type ChainEpoch,
  type EpochGenesis,
  type EpochReason,
  type OpenedEpoch,
} from './audit-chain-epochs';
import { MAX_FINDINGS_PER_CODE } from './audit-chain-policy';
import type { AuditChainStore, SealKey } from './audit-chain-store';
import { AuditEpochOpenedAudit } from './audit-epoch-action';
import type { AuditFindingEvents } from './audit-finding-events';
import { sameHash } from './audit-hash';
import type { AuditVerifier, HeldAnchor, ProvenSeal, VerifyReport } from './audit-verifier';
import type { AuditWriter } from './audit-writer';

/**
 * How often a full check may continue the reading of the outside copy (3 minutes at a time). Seven
 * years of anchors are about 65,000 objects, read well within this.
 */
const MAX_READINGS = 60;
/** Epoch numbers of which the outside copy is read; one used here or listed there costs no reading. */
const MAX_NUMBERS_READ = 100;

/** Why no epoch was opened. Nothing was changed. */
export type EpochRefusal =
  /** The outside copy is not set up: nothing shows which seal is still genuine. */
  | 'no-outside-copy'
  /** The full check did not end, or the outside copy was not read to its end. */
  | 'check-incomplete'
  /** The current epoch is not the one that was copied outside: a forged row, or a copy never sent. */
  | 'epoch-not-copied'
  /** The outside copy is ahead of this database: the reason must say so (`restore`, `rows-lost`). */
  | 'outside-is-ahead'
  /** The check found nothing, so there is nothing to recover from. */
  | 'nothing-found'
  /** Rows were changed or deleted, the chain is whole: a new epoch would seal them as they are now. */
  | 'only-rows-changed'
  /** No seal is both intact and copied outside. */
  | 'no-anchored-seal'
  /** The chain does not hold the seal that the backup's manifest names. */
  | 'backup-mismatch'
  | 'no-free-number'
  /** The chain changed meanwhile: run it again. */
  | 'chain-changed';

/** A chain head that a backup's manifest names. */
export interface KnownHead {
  readonly epoch: number;
  readonly chainSeq: bigint;
  readonly chainHash: Uint8Array;
}

export interface EpochRequest {
  readonly reason: EpochReason;
  /** After a restore: the head in the manifest of the backup. */
  readonly backupHead: KnownHead | null;
}

/** Sealed rows that the outside copy or the backup knows and this database does not hold. */
export interface LostSeals {
  readonly epoch: number;
  /** The last position here; 0 when this database never had the epoch. */
  readonly heldTo: bigint;
  readonly knownTo: bigint;
}

export interface OpenedReport {
  readonly epoch: number;
  readonly genesis: EpochGenesis;
  /** The last position the closed epoch held here. Every row above the genesis is unproven. */
  readonly closedHead: bigint;
  /** The lowest position up to there at which the copy outside disagreed. */
  readonly disputedFrom: bigint | null;
  readonly lost: readonly LostSeals[];
  readonly findingTotals: Readonly<Partial<Record<AuditAlertCode, number>>>;
  /** Null when the genesis was copied outside; else the kind of error. */
  readonly notCopied: string | null;
}

/** What the full check says, over all parts of the reading of the outside copy. */
interface Checked {
  readonly report: VerifyReport;
  readonly proven: ProvenSeal | null;
  readonly disputedFrom: bigint | null;
  readonly newestAnchor: bigint | null;
  readonly findingTotals: Readonly<Partial<Record<AuditAlertCode, number>>>;
  readonly chainFindings: number;
  /** Epochs whose genesis is not what the outside copy says. */
  readonly mismatched: ReadonlySet<number | null>;
}

/**
 * Opens a new epoch of a Market's audit chain (docs/design/domain/platform-audit.md 9.1). It never
 * repairs: the broken part stays as evidence, and the chain goes on from the last seal that is both
 * intact and vouched for by the copy outside the server, never from what the database says alone.
 * Only the operator's database login may insert an epoch.
 */
export class AuditRecovery {
  constructor(
    private readonly unitOfWork: UnitOfWork,
    private readonly store: AuditChainStore,
    private readonly verifier: AuditVerifier,
    private readonly sink: AnchorSink,
    private readonly source: AnchorSource | null,
    private readonly writer: AuditWriter,
    private readonly events: AuditFindingEvents,
    private readonly clock: Clock,
  ) {}

  async open(
    context: CallContext,
    { reason, backupHead }: EpochRequest,
  ): Promise<Result<OpenedReport, EpochRefusal>> {
    const { market } = context;
    const { source } = this;
    if (source === null) return err('no-outside-copy');
    const checked = await this.check(context);
    if (checked === null) return err('check-incomplete');

    let geneses: StoredGeneses;
    try {
      geneses = await source.geneses(market.marketId);
    } catch {
      return err('check-incomplete');
    }
    const epochs = chainEpochs(await this.read(market, () => this.store.openedEpochs(market)));
    const current = currentEpoch(epochs);
    if (current.number !== checked.report.epoch) return err('chain-changed');
    if (checked.mismatched.has(current.number)) return err('epoch-not-copied');

    const head = checked.report.pinnedHead ?? 0n;
    const lost: LostSeals[] = [];
    if (checked.newestAnchor !== null && checked.newestAnchor > head) {
      lost.push({ epoch: current.number, heldTo: head, knownTo: checked.newestAnchor });
    }
    const opened = [...geneses.byEpoch.keys()].sort((a, b) => a - b);
    // One far away was planted; one in which nothing was anchored lost nothing.
    for (const number of opened.filter(
      (epoch) => epoch > current.number && epoch <= current.number + EPOCH_REACH,
    )) {
      const known = await this.newestAnchor(source, market, number);
      if (known === null) return err('check-incomplete');
      if (known.newest > 0n) lost.push({ epoch: number, heldTo: 0n, knownTo: known.newest });
    }
    if (lost.length > 0 && reason !== 'restore' && reason !== 'rows-lost')
      return err('outside-is-ahead');
    // Rows that wait for the worker, which is stopped for this, are no reason.
    const found = Object.keys(checked.findingTotals).some((code) => code !== 'audit.seal.lagging');
    if (reason !== 'restore' && reason !== 'operator-error') {
      if (!found) return err('nothing-found');
      if (checked.chainFindings === 0) return err('only-rows-changed');
    }

    if (backupHead !== null) {
      const missing = await this.compare(market, epochs, head, backupHead);
      if (!missing.ok) return missing;
      if (missing.value !== null) {
        // The copy outside and the backup can each know more of the same epoch.
        const known = lost.findIndex(({ epoch }) => epoch === backupHead.epoch);
        if (known === -1) lost.push(missing.value);
        else if (missing.value.knownTo > lost[known]!.knownTo) lost[known] = missing.value;
      }
    }

    const from = genesisFrom(current, checked.proven);
    if (from === null) return err('no-anchored-seal');
    const number = await this.freeNumber(source, market, current.number, opened);
    if (!number.ok) return number;

    const row: OpenedEpoch = {
      epoch: number.value,
      reason,
      genesis: from.genesis,
      start: from.start,
      closedHead: head,
      disputedFrom: checked.disputedFrom,
      openedAt: this.clock.now(),
      correlationId: context.correlationId,
    };
    const total = Object.values(checked.findingTotals).reduce((sum, count) => sum + count, 0);
    const inserted = await this.insert(context, row, reason, current, total);
    if (!inserted.ok) return inserted;
    return ok({
      epoch: row.epoch,
      genesis: row.genesis,
      closedHead: row.closedHead,
      disputedFrom: row.disputedFrom,
      lost,
      findingTotals: checked.findingTotals,
      notCopied: await this.copy(market, row),
    });
  }

  /**
   * Copies the genesis of an epoch outside when that failed as it was opened. The operator names the
   * correlation id from the operator log, so a row that somebody forged is not vouched for.
   */
  async copyEpoch(
    context: CallContext,
    epoch: number,
    correlationId: string,
  ): Promise<Result<{ readonly notCopied: string | null }, 'no-outside-copy' | 'no-such-epoch'>> {
    const { market } = context;
    if (this.source === null) return err('no-outside-copy');
    const rows = await this.read(market, () => this.store.openedEpochs(market));
    const row = rows.find((opened) => opened.epoch === epoch);
    if (row?.correlationId !== correlationId) return err('no-such-epoch');
    return ok({ notCopied: await this.copy(market, row) });
  }

  private async copy(market: MarketContext, row: OpenedEpoch): Promise<string | null> {
    try {
      await this.sink.genesis(market.marketId, row.epoch, genesisText(market.marketId, row));
      return null;
    } catch (error) {
      return error instanceof Error ? error.name : 'Unknown';
    }
  }

  /** Full checks until the outside copy was read to its end; null when that does not happen. */
  private async check(context: CallContext): Promise<Checked | null> {
    const proven = new Map<bigint, ProvenSeal>();
    const held = new Map<bigint, HeldAnchor>();
    let newestAnchor: bigint | null = null;
    const totals: Partial<Record<AuditAlertCode, number>> = {};
    let chainFindings = 0;
    const mismatched = new Set<number | null>();
    for (let reading = 0; reading < MAX_READINGS; reading += 1) {
      const report = await this.verifier.verify(context, 'full');
      for (const seal of report.proven) proven.set(seal.chainSeq, seal);
      for (const anchor of report.anchorsHeld) {
        // Positions begin at 1; the table refuses an epoch that is disputed from 0.
        if (anchor.chainSeq < 1n) continue;
        held.set(anchor.chainSeq, together(held.get(anchor.chainSeq), anchor));
      }
      if (report.newestAnchor !== null && report.newestAnchor > (newestAnchor ?? 0n)) {
        newestAnchor = report.newestAnchor;
      }
      chainFindings = Math.max(chainFindings, report.chainFindings);
      // The same finding is met in every part, so the largest count and not the sum.
      for (const [code, count] of Object.entries(report.findingTotals) as [
        AuditAlertCode,
        number,
      ][]) {
        totals[code] = Math.max(totals[code] ?? 0, count);
      }
      for (const finding of report.findings) {
        if (finding.code === 'audit.epoch.mismatch') mismatched.add(finding.epoch);
      }
      // So many that they are not all listed: the current epoch may be one of the others.
      if ((totals['audit.epoch.mismatch'] ?? 0) > MAX_FINDINGS_PER_CODE) {
        mismatched.add(report.epoch);
      }
      // A chain that was never anchored is read to its end all the same.
      if (report.complete || report.anchorsMissing === 'NoAnchors') {
        const disputed = [...held.values()]
          .filter(({ agrees, chainSeq }) => !agrees && chainSeq <= (report.pinnedHead ?? 0n))
          .map(({ chainSeq }) => chainSeq);
        return {
          report,
          proven: lastProven(proven, [...held.values()]),
          disputedFrom: disputed.reduce<bigint | null>(
            (lowest, seq) => (lowest === null || seq < lowest ? seq : lowest),
            null,
          ),
          newestAnchor,
          findingTotals: totals,
          chainFindings,
          mismatched,
        };
      }
      if (report.anchorsMissing !== 'ReadingContinues') return null;
    }
    return null;
  }

  /**
   * The highest position anchored under `epoch`, 0 without one, and whether anything lies there at
   * all; null when it cannot be read. More than one reading takes is an answer too: otherwise who
   * floods the next epoch's prefix stops every recovery.
   */
  private async newestAnchor(
    source: AnchorSource,
    market: MarketContext,
    epoch: number,
  ): Promise<{ readonly newest: bigint; readonly used: boolean } | null> {
    try {
      const reading = await source.anchors(
        market.marketId,
        { number: epoch, newest: epoch },
        'recent',
      );
      const flooded = reading.missing === 'TooManyRecentAnchors';
      if (reading.missing !== null && !flooded) return null;
      const newest = reading.anchors.reduce(
        (highest, { chainSeq }) => (chainSeq !== null && chainSeq > highest ? chainSeq : highest),
        0n,
      );
      return { newest, used: flooded || newest > 0n };
    } catch {
      return null;
    }
  }

  /** The seals the backup had and this database does not; an error when it holds another seal. */
  private async compare(
    market: MarketContext,
    epochs: readonly ChainEpoch[],
    head: bigint,
    known: KnownHead,
  ): Promise<Result<LostSeals | null, EpochRefusal>> {
    const current = currentEpoch(epochs);
    const lost = { epoch: known.epoch, knownTo: known.chainSeq };
    if (known.epoch > current.number) return ok({ ...lost, heldTo: 0n });
    if (known.epoch === current.number && known.chainSeq > head) {
      return ok({ ...lost, heldTo: head });
    }
    // Position 0 is the genesis of an epoch in which nothing was sealed yet.
    if (known.chainSeq === 0n) {
      const epoch = epochs.find(({ number }) => number === known.epoch);
      return epoch !== undefined && sameHash(epoch.prev, known.chainHash)
        ? ok(null)
        : err('backup-mismatch');
    }
    const [stored] = await this.read(market, () =>
      this.store.sealsBetween(market, known.epoch, known.chainSeq, known.chainSeq, 1),
    );
    return stored !== undefined && sameHash(stored.seal.chainHash, known.chainHash)
      ? ok(null)
      : err('backup-mismatch');
  }

  /**
   * A number above every one that was ever used, here or outside: after a restore the outside copy
   * holds epochs this database never had. The worker can plant seals and checkpoints under any
   * number, and its key objects outside: what lies out of reach is not believed, and a number under
   * which anything lies is never taken. Passing one used here costs a single indexed read, so there is
   * no limit on those: a limit would be a number of planted rows that stops every recovery.
   */
  private async freeNumber(
    source: AnchorSource,
    market: MarketContext,
    current: number,
    openedOutside: readonly number[],
  ): Promise<Result<number, EpochRefusal>> {
    const usedBelow = (epoch: number) =>
      this.read(market, () => this.store.highestEpochUsed(market, epoch));
    const reach = current + EPOCH_REACH;
    const outside = openedOutside.filter((epoch) => epoch <= reach);
    const highest = Math.max(current, await usedBelow(reach + 1), ...outside);
    for (let number = highest + 1, read = 0; read < MAX_NUMBERS_READ; number += 1) {
      if (openedOutside.includes(number) || (await usedBelow(number + 1)) === number) continue;
      const anchored = await this.newestAnchor(source, market, number);
      if (anchored === null) return err('check-incomplete');
      if (!anchored.used) return ok(number);
      read += 1;
    }
    return err('no-free-number');
  }

  /** The epoch, its genesis checkpoint, the audit row and the security event, or none of them. */
  private insert(
    context: CallContext,
    row: OpenedEpoch,
    reason: EpochReason,
    current: ChainEpoch,
    findings: number,
  ): Promise<Result<void, EpochRefusal>> {
    const { market } = context;
    const { epoch, genesis, openedAt } = row;
    return this.unitOfWork.run<void, EpochRefusal>(market, async () => {
      const now = currentEpoch(chainEpochs(await this.store.openedEpochs(market)));
      if (now.number !== current.number) return err('chain-changed');
      if (genesis.chainSeq > 0n) {
        const [stored] = await this.store.sealsBetween(
          market,
          genesis.epoch,
          genesis.chainSeq,
          genesis.chainSeq,
          1,
        );
        if (stored === undefined || !sameHash(stored.seal.chainHash, genesis.chainHash)) {
          return err('chain-changed');
        }
      }
      if (!(await this.store.insertEpoch(market, row))) return err('chain-changed');
      await this.store.insertCheckpoint(market, {
        epoch,
        chainSeq: 0n,
        chainHash: genesis.chainHash,
        hashVersion: genesis.hashVersion,
        createdAt: openedAt,
      });
      await this.writer.record(
        context,
        AuditEpochOpenedAudit.entry('market', {
          after: {
            epoch,
            reason,
            genesisEpoch: genesis.epoch,
            genesisPosition: Number(genesis.chainSeq),
            closedHead: Number(row.closedHead),
            disputedFrom: row.disputedFrom === null ? null : Number(row.disputedFrom),
            findings,
          },
        }),
      );
      await this.events.record(context, { code: 'epoch-opened', severity: 's2', count: 1 });
      return ok(undefined);
    });
  }

  private read<T>(market: MarketContext, work: () => Promise<T>): Promise<T> {
    return this.unitOfWork
      .run<T, never>(market, async () => ok(await work()), { readOnly: true })
      .then((result) => {
        if (!result.ok) throw new Error('unreachable: a read never declines');
        return result.value;
      });
  }
}

/**
 * Where the new epoch starts: the last proven seal, or the start of the current epoch when that has
 * a genesis of its own, which the outside copy also holds.
 */
function genesisFrom(
  current: ChainEpoch,
  proven: ProvenSeal | null,
): { readonly genesis: EpochGenesis; readonly start: SealKey } | null {
  if (proven !== null) {
    const { chainSeq, chainHash, hashVersion, start } = proven;
    return { genesis: { epoch: current.number, chainSeq, chainHash, hashVersion }, start };
  }
  if (current.start === null) return null;
  const { number: epoch, prev: chainHash, hashVersion, start } = current;
  return { genesis: { epoch, chainSeq: 0n, chainHash, hashVersion }, start };
}

/** What two parts of the reading say about one position. */
function together(before: HeldAnchor | undefined, now: HeldAnchor): HeldAnchor {
  if (before === undefined) return now;
  return {
    chainSeq: now.chainSeq,
    writtenAt: earlier(before.writtenAt, now.writtenAt),
    agrees: before.agrees && now.agrees,
  };
}

/**
 * The highest proven seal whose anchor was written in its turn. A chain that somebody rewrote can be
 * given new anchors at positions the sealer left out, but only now: the store dates them. So an anchor
 * counts only when none of a higher position is older, and none of a lower one that disagrees.
 */
function lastProven(
  proven: ReadonlyMap<bigint, ProvenSeal>,
  held: readonly HeldAnchor[],
): ProvenSeal | null {
  const sorted = [...held].sort((a, b) => (a.chainSeq < b.chainSeq ? -1 : 1));
  const inTurn = new Set<bigint>();
  let oldestAbove: Temporal.Instant | null = null;
  for (const { chainSeq, writtenAt } of [...sorted].reverse()) {
    if (oldestAbove === null || Temporal.Instant.compare(writtenAt, oldestAbove) <= 0) {
      inTurn.add(chainSeq);
      oldestAbove = writtenAt;
    }
  }
  let last: ProvenSeal | null = null;
  let disputedSince: Temporal.Instant | null = null;
  for (const { chainSeq, writtenAt, agrees } of sorted) {
    if (!agrees) {
      disputedSince = disputedSince === null ? writtenAt : earlier(disputedSince, writtenAt);
    } else if (
      inTurn.has(chainSeq) &&
      (disputedSince === null || Temporal.Instant.compare(writtenAt, disputedSince) < 0)
    ) {
      last = proven.get(chainSeq) ?? last;
    }
  }
  return last;
}

function earlier(a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant {
  return Temporal.Instant.compare(a, b) <= 0 ? a : b;
}
