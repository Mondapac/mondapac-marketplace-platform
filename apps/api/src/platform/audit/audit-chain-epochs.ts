import type { Temporal } from '@mondapac/shared-kernel';
import { chainHashText, genesisPrev } from './audit-hash';

/**
 * The epochs of a Market's audit chain (docs/design/domain/platform-audit.md 9.1; DP 11.13). Epoch
 * 1 is implicit; a later one exists only as a row an operator opened after a break or a restore. It
 * continues from the last seal of the epoch before it that was still proven, its genesis. What the
 * older epoch holds above that seal stays as evidence and counts for nothing.
 */

/** The position of an audit row in time order: `(occurred_at, id)` (PA 6.1). */
export interface SealKey {
  readonly occurredAt: Temporal.Instant;
  readonly auditLogId: string;
}

/** Why an epoch was opened; the CHECK on `reason_code` lists the same. */
export const EPOCH_REASONS = [
  'broken-link',
  'foreign-seal',
  'watermark-future',
  'operator-error',
  /** The outside copy knows newer seals and nobody restored a backup: the end was cut off. */
  'rows-lost',
  'restore',
] as const;
export type EpochReason = (typeof EPOCH_REASONS)[number];

/**
 * How far above the current epoch a used number is believed. Numbers are used one after the other, so
 * one far above was planted, and a new epoch does not step over it.
 */
export const EPOCH_REACH = 1000;

/** The seal an epoch continues from. Position 0 is the genesis of an epoch that sealed no row. */
export interface EpochGenesis {
  readonly epoch: number;
  readonly chainSeq: bigint;
  readonly chainHash: Uint8Array;
  readonly hashVersion: number;
}

/** One row of `platform.audit_chain_epochs`. */
export interface OpenedEpoch {
  readonly epoch: number;
  readonly reason: string;
  readonly genesis: EpochGenesis;
  /** The starting watermark: the greatest key sealed up to the genesis seal. */
  readonly start: SealKey;
  /** The last position the closed epoch held as it was closed; 0 when it held none. */
  readonly closedHead: bigint;
  /** The lowest position up to there at which the copy outside disagreed; null for none. */
  readonly disputedFrom: bigint | null;
  readonly openedAt: Temporal.Instant;
  readonly correlationId: string;
}

/** One epoch as the sealer and the verifier use it. */
export interface ChainEpoch {
  readonly number: number;
  /** Null for epoch 1. */
  readonly opened: OpenedEpoch | null;
  /** The `prev` of its first seal. */
  readonly prev: Uint8Array;
  /** The hash version its first seal may not go below; 0 for epoch 1. */
  readonly hashVersion: number;
  readonly start: SealKey | null;
  /** The last position that counts; null in the current epoch, where every one does. */
  readonly upTo: bigint | null;
}

/** The seals that count: those of `epoch`, up to `upTo` when that is given. */
export type SealCoverage = Pick<ChainEpoch, 'upTo'> & { readonly epoch: number };

/** The epochs from the first to the current one, from the rows of the Market in any order. */
export function chainEpochs(rows: readonly OpenedEpoch[]): readonly [ChainEpoch, ...ChainEpoch[]] {
  const opened = [...rows].sort((a, b) => a.epoch - b.epoch);
  const upTo = (index: number): bigint | null => opened[index]?.genesis.chainSeq ?? null;
  return [
    { number: 1, opened: null, prev: genesisPrev(), hashVersion: 0, start: null, upTo: upTo(0) },
    ...opened.map((row, index) => ({
      number: row.epoch,
      opened: row,
      prev: row.genesis.chainHash,
      hashVersion: row.genesis.hashVersion,
      start: row.start,
      upTo: upTo(index + 1),
    })),
  ];
}

/** The epoch the sealer writes. */
export function currentEpoch(epochs: readonly ChainEpoch[]): ChainEpoch {
  return epochs[epochs.length - 1]!;
}

/** Where a seal must lie to count for its row. */
export function coverageOf(epochs: readonly ChainEpoch[]): SealCoverage[] {
  return epochs.map(({ number, upTo }) => ({ epoch: number, upTo }));
}

/**
 * The genesis as it is copied outside, under a key of its own. The same row always gives the same
 * text: sending it again changes nothing, and the verifier compares text with text.
 */
export function genesisText(marketId: string, row: OpenedEpoch): string {
  return JSON.stringify({
    format: 1,
    kind: 'genesis',
    marketId,
    epoch: row.epoch,
    reason: row.reason,
    genesisEpoch: row.genesis.epoch,
    genesisChainSeq: row.genesis.chainSeq.toString(),
    genesisChainHash: chainHashText(row.genesis.chainHash),
    genesisHashVersion: row.genesis.hashVersion,
    startOccurredAt: row.start.occurredAt.toString(),
    startAuditLogId: row.start.auditLogId,
    closedHead: row.closedHead.toString(),
    disputedFrom: row.disputedFrom?.toString() ?? null,
    openedAt: row.openedAt.toString(),
    correlationId: row.correlationId,
  });
}
