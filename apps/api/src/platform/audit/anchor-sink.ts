import { Logger } from '@nestjs/common';
import type { ContentHash, MarketId, Temporal } from '@mondapac/shared-kernel';

/**
 * One chain head copied outside the database (docs/design/domain/platform-audit.md 7.1 steps 5
 * and 6, 8). The hash is in `ContentHash` text form (`sha256:`), the form of every boundary
 * (PA 6.3, F8). Ids and codes only: an anchor holds no row content.
 */
export interface ChainAnchor {
  readonly marketId: MarketId;
  readonly epoch: number;
  readonly chainSeq: bigint;
  readonly chainHash: ContentHash;
  readonly hashVersion: number;
  /** From the sealer's Clock. */
  readonly at: Temporal.Instant;
}

/**
 * The external copy of chain checkpoints (PA 8). `checkpoint` is sent after the unit that
 * inserted the checkpoint row commits, and for a head that stayed quiet for an hour; `heartbeat` once per UTC date and Market with the current
 * head, whether or not it moved, and with no checkpoint row (PA 7.1 step 6). A failed send
 * alerts `audit.anchor.failed`; the sealer continues and sends again a minute later. A send
 * that finds other content under its key rejects with {@link AnchorConflictError} and alerts
 * `audit.anchor.mismatch`.
 *
 * The worker binds the Object Lock anchor (`s3-anchor-store.ts`) when `AUDIT_ANCHOR_*` is set
 * (ADR-0032 decision 2, due before the hardening trigger), and {@link LogAnchorSink} otherwise.
 */
export interface AnchorSink {
  checkpoint(anchor: ChainAnchor): Promise<void>;
  heartbeat(anchor: ChainAnchor): Promise<void>;
  /**
   * Tells the monitor outside the server that the chain was compared with all its anchors and
   * nothing was found. Without it, whoever holds the verifier's job lock could stop the comparison
   * in silence.
   */
  verified(chain: VerifiedChain): Promise<void>;
  /**
   * Copies the genesis of an opened epoch (`genesisText`) outside. Only the operator command calls
   * it: were the worker to send one that is missing, it would vouch for a forged epoch row.
   */
  genesis(marketId: MarketId, epoch: number, text: string): Promise<void>;
}

/** A chain that a full verification found clean, up to `chainSeq`. */
export type VerifiedChain = Pick<ChainAnchor, 'marketId' | 'epoch' | 'chainSeq' | 'at'>;

/** Nest token of the {@link AnchorSink}. */
export const ANCHOR_SINK = Symbol('ANCHOR_SINK');

/**
 * The key already holds something else than what was sent: somebody wrote this anchor before the
 * sealer, or the chain was rewritten. Sending again cannot help; it is a finding, not an outage.
 */
export class AnchorConflictError extends Error {
  override readonly name = 'AnchorConflictError';
  constructor() {
    super('the anchor key already holds different content');
  }
}

/** The anchor store did not answer as it should. Names the kind of error only, never a value. */
export class AnchorStoreUnavailableError extends Error {
  override readonly name = 'AnchorStoreUnavailableError';
  constructor(readonly reason: string) {
    super(`the anchor store is not available (${reason})`);
  }
}

/**
 * Which anchors to read: `all` for a full verification; `recent` for the hourly one, the last
 * days by the anchor store's own dates, never by anything the database says (its owner is who
 * the anchor guards against).
 */
export type AnchorScope = 'all' | 'recent';

/**
 * The readable side of the anchor (PA 8 (f), `AnchorSource`): every stored version of every
 * checkpoint and heartbeat anchor of a Market and epoch. Null while the log anchor is bound: it
 * cannot be read back, so check (f) is then a runbook comparison against the logs. The verifier
 * runs check (f) whenever there is one.
 */
export interface AnchorSource {
  /**
   * The anchors of `epoch`, at most one per `chain_seq`, each with every version stored. It never
   * rejects for an object it cannot read: what was read is compared, whatever is missing.
   */
  anchors(marketId: MarketId, epoch: ReadEpoch, scope: AnchorScope): Promise<AnchorReading>;
  /** The genesis of every epoch opened outside, by epoch. Rejects when they cannot be read. */
  geneses(marketId: MarketId): Promise<StoredGeneses>;
}

/** The epoch whose anchors are read, and the newest one there is: an anchor above it is not the sealer's. */
export interface ReadEpoch {
  readonly number: number;
  readonly newest: number;
}

export interface StoredGeneses {
  readonly byEpoch: ReadonlyMap<number, StoredGenesis>;
  /** Something lies there that no operator command writes, or far more than they do. */
  readonly stray: boolean;
}

export interface StoredGenesis {
  /** Every version of it. */
  readonly texts: readonly string[];
  /** It was deleted, or is not something the operator command writes. */
  readonly damaged: boolean;
}

export interface AnchorReading {
  readonly anchors: readonly StoredAnchor[];
  /** Why the reading has gaps: the kind of error only. Null when everything was read. */
  readonly missing: string | null;
}

/** What is anchored at one position, over every key and version that names it. */
export interface StoredAnchor {
  /** Null for a damaged object whose key names no position either. */
  readonly chainSeq: bigint | null;
  readonly versions: readonly ContentHash[];
  /**
   * True when an object here cannot be the sealer's: it is not a readable anchor, it disagrees
   * with its own key, it was written on another day than it names, or somebody deleted it (the
   * versions stay; the delete marker tells).
   */
  readonly damaged?: boolean;
  /**
   * When the store first took something here, by its own clock: whoever holds the write key cannot
   * date an object back. Absent when it does not say, which counts as before everything else.
   */
  readonly writtenAt?: Temporal.Instant;
}

/** Nest token of the {@link AnchorSource}, or null when the anchors cannot be read back. */
export const ANCHOR_SOURCE = Symbol('ANCHOR_SOURCE');

/**
 * The Phase 2 anchor (PA 8, Hassan Q8): one structured log line per checkpoint
 * (`audit.checkpoint`) and per heartbeat (`audit.heartbeat`), with Market, epoch, `chain_seq`,
 * the chain hash as `sha256:` and the instant. It can be written but not read back. Accepted
 * only while no environment of the hardening trigger exists and all data is synthetic.
 */
export class LogAnchorSink implements AnchorSink {
  private readonly logger = new Logger('AuditAnchor');

  checkpoint(anchor: ChainAnchor): Promise<void> {
    this.logger.log({ msg: 'audit.checkpoint', ...lineOf(anchor) });
    return Promise.resolve();
  }

  heartbeat(anchor: ChainAnchor): Promise<void> {
    this.logger.log({ msg: 'audit.heartbeat', ...lineOf(anchor) });
    return Promise.resolve();
  }

  /** Never called: nothing can be compared with log lines. */
  verified(): Promise<void> {
    return Promise.resolve();
  }

  /** Never called: an epoch is opened only where the outside copy can be read. */
  genesis(): Promise<void> {
    return Promise.reject(new AnchorStoreUnavailableError('NotSetUp'));
  }
}

function lineOf(anchor: ChainAnchor) {
  return {
    marketId: anchor.marketId,
    epoch: anchor.epoch,
    // A bigint is not JSON: log lines carry chain_seq as a string (DP 11.3).
    chainSeq: anchor.chainSeq.toString(),
    chainHash: anchor.chainHash,
    hashVersion: anchor.hashVersion,
    at: anchor.at.toString(),
  };
}
