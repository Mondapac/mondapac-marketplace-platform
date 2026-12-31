import { parseContentHash, Temporal } from '@mondapac/shared-kernel';
import type { ContentHash, MarketId } from '@mondapac/shared-kernel';
import type { ChainAnchor, VerifiedChain } from './anchor-sink';

/**
 * The names and the content of the anchor objects (docs/design/domain/platform-audit.md 8):
 * - `audit-anchors/<market>/<epoch>/<chain_seq>`, one per checkpoint;
 * - `audit-anchors/<market>/heartbeat/<UTC date>`, one per Market and date;
 * - `audit-anchors/<market>/verified/<UTC date>T<hour>`, after a full comparison without a finding.
 *   It is no anchor and never read back here: the monitor outside the server waits for it;
 * - `audit-anchors/<market>/genesis/<epoch>`, when an operator opens a new epoch (9.1);
 * - `audit-anchors/operator-log/<UTC date>/<time>-<correlation id>`, the operator log (9.2). No Market
 *   has that name: a Market id has no small letters.
 *
 * `chain_seq` has 19 digits (the length of the largest bigint), so the store lists the anchors
 * in chain order and the hourly check can start in the middle. The content is one small JSON
 * object with ids, a position and a hash; it repeats what the key says, so an object copied to
 * another key is found.
 */

export type AnchorKind = 'checkpoint' | 'heartbeat';

/** An anchor object is about 250 bytes. A larger one is not the sealer's and is never read. */
export const MAX_ANCHOR_BYTES = 1024;

const FORMAT = 1;
const SEQ_DIGITS = 19;
const MAX_SEQ = 9_223_372_036_854_775_807n;

export function checkpointPrefix(marketId: MarketId, epoch: number): string {
  return `audit-anchors/${marketId}/${epoch}/`;
}

export function heartbeatPrefix(marketId: MarketId): string {
  return `audit-anchors/${marketId}/heartbeat/`;
}

export function checkpointKey(marketId: MarketId, epoch: number, chainSeq: bigint): string {
  return `${checkpointPrefix(marketId, epoch)}${chainSeq.toString().padStart(SEQ_DIGITS, '0')}`;
}

export function heartbeatKey(marketId: MarketId, date: Temporal.PlainDate): string {
  return `${heartbeatPrefix(marketId)}${date.toString()}`;
}

/** Named by the hour, because the full verification of one date can end later than the next one's. */
export function verifiedKey(marketId: MarketId, at: Temporal.Instant): string {
  const hour = at.toZonedDateTimeISO('UTC').toPlainDateTime().toString().slice(0, 13);
  return `audit-anchors/${marketId}/verified/${hour}`;
}

export function genesisPrefix(marketId: MarketId): string {
  return `audit-anchors/${marketId}/genesis/`;
}

export function genesisKey(marketId: MarketId, epoch: number): string {
  return `${genesisPrefix(marketId)}${epoch}`;
}

/** The epoch a genesis key names; null for any other key. */
export function epochOfGenesisKey(key: string): number | null {
  const digits = /\/genesis\/([1-9]\d{0,9})$/.exec(key)?.[1];
  return digits === undefined ? null : Number(digits);
}

export function operatorLogKey(at: Temporal.Instant, correlationId: string): string {
  const [date, time] = at.toString({ fractionalSecondDigits: 3 }).split('T') as [string, string];
  return `audit-anchors/operator-log/${date}/${time.replace(/[:.Z]/g, '')}-${correlationId}`;
}

export function encodeVerified({ marketId, epoch, chainSeq, at }: VerifiedChain): string {
  return JSON.stringify({
    format: FORMAT,
    kind: 'verified',
    marketId,
    epoch,
    chainSeq: chainSeq.toString(),
    at: at.toString(),
  });
}

export function utcDate(instant: Temporal.Instant): Temporal.PlainDate {
  return instant.toZonedDateTimeISO('UTC').toPlainDate();
}

export function anchorKey(kind: AnchorKind, anchor: ChainAnchor): string {
  return kind === 'checkpoint'
    ? checkpointKey(anchor.marketId, anchor.epoch, anchor.chainSeq)
    : heartbeatKey(anchor.marketId, utcDate(anchor.at));
}

/** The position a checkpoint key names; null for any other key. */
export function positionOfKey(key: string): bigint | null {
  const digits = /^audit-anchors\/[^/]+\/\d+\/(\d{19})$/.exec(key)?.[1];
  if (digits === undefined) return null;
  const seq = BigInt(digits);
  // Positions begin at 1, and 19 digits can pass what a bigint column holds: such a key names none.
  return seq < 1n || seq > MAX_SEQ ? null : seq;
}

/** The date a heartbeat key names; null for any other key. */
export function dateOfKey(key: string): Temporal.PlainDate | null {
  const date = /\/heartbeat\/(\d{4}-\d{2}-\d{2})$/.exec(key)?.[1];
  if (date === undefined) return null;
  try {
    return Temporal.PlainDate.from(date);
  } catch {
    return null;
  }
}

export function encodeAnchor(kind: AnchorKind, anchor: ChainAnchor): string {
  return JSON.stringify({
    format: FORMAT,
    kind,
    marketId: anchor.marketId,
    epoch: anchor.epoch,
    // Text: a bigint is not JSON (DP 11.3).
    chainSeq: anchor.chainSeq.toString(),
    chainHash: anchor.chainHash,
    hashVersion: anchor.hashVersion,
    at: anchor.at.toString(),
  });
}

/** What one stored anchor says. */
export interface AnchorRecord {
  readonly epoch: number;
  readonly chainSeq: bigint;
  readonly chainHash: ContentHash;
  readonly hashVersion: number;
}

/**
 * Reads the content stored under `key`. Null when it is not an anchor the sealer writes there:
 * no JSON object, a missing or malformed field, or content that belongs to another key.
 */
export function decodeAnchor(marketId: MarketId, key: string, text: string): AnchorRecord | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { format, kind, epoch, chainSeq, chainHash, hashVersion, at } = value as Record<
    string,
    unknown
  >;
  if (format !== FORMAT || (value as { marketId?: unknown }).marketId !== marketId) return null;
  if (kind !== 'checkpoint' && kind !== 'heartbeat') return null;
  if (!isPositiveInteger(epoch) || !isPositiveInteger(hashVersion)) return null;
  if (typeof chainSeq !== 'string' || !/^[1-9]\d{0,18}$/.test(chainSeq)) return null;
  const seq = BigInt(chainSeq);
  if (seq > MAX_SEQ) return null;
  const hash = parseContentHash(chainHash);
  if (!hash.ok || !hash.value.startsWith('sha256:')) return null;
  if (typeof at !== 'string') return null;
  let instant: Temporal.Instant;
  try {
    instant = Temporal.Instant.from(at);
  } catch {
    return null;
  }
  const record = { epoch, chainSeq: seq, chainHash: hash.value, hashVersion };
  return anchorKey(kind, { marketId, ...record, at: instant }) === key ? record : null;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}
