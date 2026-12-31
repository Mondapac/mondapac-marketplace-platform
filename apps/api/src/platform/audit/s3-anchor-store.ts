import {
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Temporal } from '@mondapac/shared-kernel';
import type { Clock, ContentHash, MarketId } from '@mondapac/shared-kernel';
import {
  anchorKey,
  checkpointKey,
  checkpointPrefix,
  dateOfKey,
  decodeAnchor,
  encodeAnchor,
  heartbeatKey,
  heartbeatPrefix,
  MAX_ANCHOR_BYTES,
  positionOfKey,
  utcDate,
  type AnchorKind,
  type AnchorRecord,
} from './anchor-object';
import {
  AnchorConflictError,
  AnchorStoreUnavailableError,
  type AnchorReading,
  type AnchorScope,
  type AnchorSink,
  type AnchorSource,
  type ChainAnchor,
  type StoredAnchor,
} from './anchor-sink';
import { KNOWN_EPOCHS, RECENT_ANCHOR_DAYS } from './audit-chain-policy';

// The outside copy of the audit chain (docs/design/domain/platform-audit.md 8, ADR-0032 decision
// 2): a versioned S3 bucket with Object Lock, whose default retention is in compliance mode. It
// is not the ObjectStore port: that one cannot list versions, and this bucket has credentials of
// its own. Two of them: the sink's may only put, the source's may only list and get versions.

/** One attempt of a request. The abort signals below also end the retries. */
const ATTEMPT_TIMEOUT_MS = 4_000;
/** Everything one send does, the read-back included: the sealer waits for it. */
const SEND_TIMEOUT_MS = 10_000;
/** Reading the anchors of a Market back; what is not read by then is missing. */
const READ_TIMEOUT_MS = 180_000;
/** One request of a reading, its answer read to the end: a stalled one must not use up the rest. */
const REQUEST_TIMEOUT_MS = 10_000;
/** Objects read at once (the AWS client keeps 50 connections). */
const READ_CONCURRENCY = 48;
/**
 * A store that gave nothing after this many failures is down: do not ask for the rest. A refused
 * object is not such a failure: a hundred planted ones would hide every anchor listed after them.
 */
const FAILURES_WITHOUT_ANSWER = 20;
/** Versions read of one key when a send finds it taken; the sealer writes one. */
const MAX_VERSIONS_OF_KEY = 20;
/** Refused whatever the object: the credential is wrong. */
const CREDENTIAL_REFUSALS: readonly string[] = [
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'RequestTimeTooSkewed',
  'ExpiredToken',
  'InvalidToken',
];
/** How far the store's clock may be from the date a heartbeat names. */
const CLOCK_TOLERANCE = Temporal.Duration.from({ hours: 1 });

/**
 * An S3 client for one of the two anchor credentials. They are always given: without a key the
 * AWS client would fall back to the server's own role, which must have no access to this bucket.
 */
export function anchorS3Client(options: {
  readonly region: string;
  readonly credentials: { readonly accessKeyId: string; readonly secretAccessKey: string };
}): S3Client {
  return new S3Client({
    region: options.region,
    credentials: options.credentials,
    maxAttempts: 2,
    requestHandler: {
      connectionTimeout: 2_000,
      requestTimeout: ATTEMPT_TIMEOUT_MS,
      // Without it the client only logs a warning, and a dead connection is never tried again.
      throwOnRequestTimeout: true,
    },
  });
}

/**
 * Writes anchors. Every put is conditional (`If-None-Match: *`), so an anchor is written once and
 * never replaced. No retention header is sent: the bucket's default applies, and the credential
 * needs no right to set one. When the key is taken, what is there decides: the same anchor (a
 * retry, or a second heartbeat of the date) is success, anything else {@link AnchorConflictError}.
 */
export class S3AnchorSink implements AnchorSink {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly stored: S3AnchorSource,
  ) {}

  checkpoint(anchor: ChainAnchor): Promise<void> {
    return this.put('checkpoint', anchor);
  }

  heartbeat(anchor: ChainAnchor): Promise<void> {
    return this.put('heartbeat', anchor);
  }

  private async put(kind: AnchorKind, anchor: ChainAnchor): Promise<void> {
    const key = anchorKey(kind, anchor);
    const signal = AbortSignal.timeout(SEND_TIMEOUT_MS);
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: encodeAnchor(kind, anchor),
      ContentType: 'application/json',
      // S3 refuses a put into a bucket with a default retention that carries no checksum.
      ChecksumAlgorithm: 'SHA256',
      IfNoneMatch: '*',
    });
    try {
      await this.client.send(command, { abortSignal: signal });
      return;
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412) {
        // Also a 409, a write racing this one: the sealer sends again.
        throw unavailable(error);
      }
    }
    const { records, damaged } = await this.stored.read(anchor.marketId, key, signal);
    if (damaged || !records.every((record) => agrees(kind, record, anchor))) {
      throw new AnchorConflictError();
    }
  }
}

/**
 * Whether the stored anchor allows the one being sent. A checkpoint must be the same. The
 * heartbeat of a date may name another position, because the chain grows during the day, but no
 * epoch that is not open yet; at the same position it must be the same. A head that went
 * backwards is the verifier's to find: here it could also be another worker that was a moment
 * faster.
 */
function agrees(kind: AnchorKind, stored: AnchorRecord, sent: ChainAnchor): boolean {
  const samePlace = stored.epoch === sent.epoch && stored.chainSeq === sent.chainSeq;
  if (!samePlace) return kind === 'heartbeat' && stored.epoch <= sent.epoch;
  return stored.chainHash === sent.chainHash && stored.hashVersion === sent.hashVersion;
}

/** Everything stored under one key. */
interface KeyContent {
  readonly key: string;
  readonly records: readonly AnchorRecord[];
  readonly damaged: boolean;
}

interface ListedVersion {
  readonly id: string;
  readonly size: number;
  readonly written: Date;
}

interface Listed {
  readonly versions: ListedVersion[];
  /** A delete marker lies on it: nobody deletes an anchor. */
  deleted: boolean;
}

/** One reading: its deadline, and what went wrong in it. */
interface Reading {
  readonly signal: AbortSignal;
  /** The first object the store gave; proves at the end that the credential still reads. */
  given: { readonly key: string; readonly version: ListedVersion } | null;
  /** Failures that are the store's, not an object's. */
  failed: number;
  /** Objects the store said no to: damaged when the credential reads, else missing. */
  readonly refused: { readonly key: string; readonly reason: string }[];
  missing: string | null;
}

/**
 * Reads anchors back, every version of every key; it needs the rights to list and get versions.
 *
 * Whoever holds the write credential can put anything beside the anchors, and nobody can take it
 * away again. So no object can stop a reading: one that the store refuses to give, while it gives
 * others, is damaged; the newest are read first, because a rewritten chain differs from every
 * anchor after the change; and what was read is always answered.
 */
export class S3AnchorSource implements AnchorSource {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly clock: Clock,
    private readonly requestTimeoutMs = REQUEST_TIMEOUT_MS,
  ) {}

  async anchors(marketId: MarketId, epoch: number, scope: AnchorScope): Promise<AnchorReading> {
    const reading: Reading = {
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
      given: null,
      failed: 0,
      refused: [],
      missing: null,
    };
    const heartbeats = await this.contents(
      marketId,
      heartbeatPrefix(marketId),
      scope === 'all'
        ? null
        : heartbeatKey(
            marketId,
            utcDate(this.clock.now()).subtract({ days: RECENT_ANCHOR_DAYS + 1 }),
          ),
      reading,
    );
    // The recent checkpoints start at the oldest recent heartbeat. Without one (a new chain, or
    // heartbeats that stopped) every checkpoint is read.
    let from: bigint | null = null;
    if (scope === 'recent') {
      for (const { records } of heartbeats) {
        for (const record of records) {
          if (record.epoch === epoch && (from === null || record.chainSeq < from)) {
            from = record.chainSeq;
          }
        }
      }
    }
    const checkpoints = await this.contents(
      marketId,
      checkpointPrefix(marketId, epoch),
      from === null ? null : checkpointKey(marketId, epoch, from - 1n),
      reading,
    );
    const refused = await this.refusedOnes(marketId, reading);
    return {
      anchors: byPosition(epoch, [...checkpoints, ...heartbeats, ...refused]),
      missing: reading.missing,
    };
  }

  /** The versions of exactly `key`, within the caller's deadline. Rejects when one is missing. */
  async read(marketId: MarketId, key: string, signal: AbortSignal): Promise<KeyContent> {
    const command = new ListObjectVersionsCommand({
      Bucket: this.bucket,
      Prefix: key,
      MaxKeys: MAX_VERSIONS_OF_KEY + 1,
    });
    try {
      const page = await this.client.send(command, { abortSignal: signal });
      // Longer keys with the same beginning sort after it; they are not this anchor.
      const versions = (page.Versions ?? []).filter((version) => version.Key === key);
      const deleted = (page.DeleteMarkers ?? []).some((marker) => marker.Key === key);
      if (versions.length === 0) throw new AnchorStoreUnavailableError('AnchorNotListed');
      const records: AnchorRecord[] = [];
      let damaged = deleted || versions.length > MAX_VERSIONS_OF_KEY;
      for (const version of versions.slice(0, MAX_VERSIONS_OF_KEY)) {
        try {
          const record = await this.record(marketId, key, listedVersion(version), signal);
          if (record === null) damaged = true;
          else records.push(record);
        } catch (error) {
          // AccessDenied can also be the credential's: the verifier tells the two apart.
          if (!isRefusal(error) || unavailable(error).reason === 'AccessDenied') throw error;
          damaged = true;
        }
      }
      return { key, records, damaged };
    } catch (error) {
      throw unavailable(error);
    }
  }

  /** Every key under `prefix` after `after`, with the content of each version that can be read. */
  private async contents(
    marketId: MarketId,
    prefix: string,
    after: string | null,
    reading: Reading,
  ): Promise<KeyContent[]> {
    const listed = [...(await this.list(prefix, after, reading))].reverse();
    const contents: KeyContent[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < listed.length; index = next++) {
        if (reading.signal.aborted) return;
        if (reading.given === null && reading.failed >= FAILURES_WITHOUT_ANSWER) return;
        const [key, { versions, deleted }] = listed[index]!;
        const records: AnchorRecord[] = [];
        let damaged = deleted;
        for (const version of versions) {
          try {
            const record = await this.record(marketId, key, version, reading.signal, () => {
              reading.given ??= { key, version };
            });
            if (record === null) damaged = true;
            else records.push(record);
          } catch (error) {
            const { reason } = unavailable(error);
            if (isRefusal(error)) {
              reading.refused.push({ key, reason });
            } else {
              reading.failed += 1;
              reading.missing ??= reason;
            }
          }
        }
        contents.push({ key, records, damaged });
      }
    };
    await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
    if (contents.length < listed.length) reading.missing ??= 'TimeoutError';
    return contents;
  }

  /**
   * What the refusals of a reading mean. When an object given before is given again now, the
   * credential reads and the refused objects are wrong (an archive class, a foreign encryption
   * key): damaged. Otherwise the right to read is gone, perhaps on the way: missing.
   */
  private async refusedOnes(marketId: MarketId, reading: Reading): Promise<KeyContent[]> {
    const [first] = reading.refused;
    if (first === undefined) return [];
    if (reading.given !== null) {
      const { key, version } = reading.given;
      try {
        await this.record(marketId, key, version, reading.signal);
        return reading.refused.map((refused) => ({ key: refused.key, records: [], damaged: true }));
      } catch {
        // The reason of the refusals below says more.
      }
    }
    reading.missing ??= first.reason;
    return [];
  }

  /** The keys under `prefix` in their order. A listing cut short is kept and named missing. */
  private async list(
    prefix: string,
    after: string | null,
    reading: Reading,
  ): Promise<Map<string, Listed>> {
    const keys = new Map<string, Listed>();
    const at = (key: string): Listed => {
      let entry = keys.get(key);
      if (entry === undefined) keys.set(key, (entry = { versions: [], deleted: false }));
      return entry;
    };
    let keyMarker = after ?? undefined;
    let versionIdMarker: string | undefined;
    try {
      for (;;) {
        const command = new ListObjectVersionsCommand({
          Bucket: this.bucket,
          Prefix: prefix,
          KeyMarker: keyMarker,
          VersionIdMarker: versionIdMarker,
        });
        const page = await this.client.send(command, {
          abortSignal: this.requestSignal(reading.signal),
        });
        for (const version of page.Versions ?? []) {
          at(version.Key ?? prefix).versions.push(listedVersion(version));
        }
        for (const marker of page.DeleteMarkers ?? []) at(marker.Key ?? prefix).deleted = true;
        if (page.IsTruncated !== true) return keys;
        // A listing cut short must never pass for a complete one, nor go round in circles.
        if (
          page.NextKeyMarker === undefined ||
          (page.NextKeyMarker === keyMarker && page.NextVersionIdMarker === versionIdMarker)
        ) {
          throw new AnchorStoreUnavailableError('IncompleteListing');
        }
        keyMarker = page.NextKeyMarker;
        versionIdMarker = page.NextVersionIdMarker;
      }
    } catch (error) {
      reading.missing ??= unavailable(error).reason;
      return keys;
    }
  }

  private requestSignal(signal: AbortSignal): AbortSignal {
    return AbortSignal.any([signal, AbortSignal.timeout(this.requestTimeoutMs)]);
  }

  /**
   * One version as an anchor; null when it is not one the sealer wrote there, then. What its key,
   * size or date already rules out is never fetched. `given` is told that the store gave it.
   */
  private async record(
    marketId: MarketId,
    key: string,
    version: ListedVersion,
    signal: AbortSignal,
    given?: () => void,
  ): Promise<AnchorRecord | null> {
    if (positionOfKey(key) === null && dateOfKey(key) === null) return null;
    if (version.size > MAX_ANCHOR_BYTES || !writtenOnItsDate(key, version.written)) return null;
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      VersionId: version.id,
    });
    const request = this.requestSignal(signal);
    const { Body } = await this.client.send(command, { abortSignal: request });
    if (Body === undefined) throw new AnchorStoreUnavailableError('EmptyAnswer');
    // The client's own time limits end with the headers; this one covers the content too.
    const text = await beforeAbort(request, Body.transformToString());
    given?.();
    const record = decodeAnchor(marketId, key, text);
    return record !== null && KNOWN_EPOCHS.includes(record.epoch) ? record : null;
  }
}

function listedVersion(version: {
  readonly VersionId?: string | undefined;
  readonly Size?: number | undefined;
  readonly LastModified?: Date | undefined;
}): ListedVersion {
  const { VersionId: id, Size: size, LastModified: written } = version;
  if (id === undefined || size === undefined || written === undefined) {
    throw new AnchorStoreUnavailableError('IncompleteListing');
  }
  return { id, size, written };
}

/**
 * A heartbeat is written on the date it names, by the store's own clock. One written before would
 * take the place of the real one; one written after would hide that it is missing.
 */
function writtenOnItsDate(key: string, written: Date): boolean {
  const date = dateOfKey(key);
  if (date === null) return true;
  const at = Temporal.Instant.fromEpochMilliseconds(written.getTime());
  const start = date.toZonedDateTime('UTC').toInstant();
  return (
    Temporal.Instant.compare(at, start.subtract(CLOCK_TOLERANCE)) >= 0 &&
    Temporal.Instant.compare(at, start.add({ hours: 24 }).add(CLOCK_TOLERANCE)) < 0
  );
}

/** One entry per position, over its checkpoint and any heartbeat that named it. */
function byPosition(epoch: number, contents: readonly KeyContent[]): StoredAnchor[] {
  const positions = new Map<bigint, { versions: ContentHash[]; damaged: boolean }>();
  const at = (chainSeq: bigint) => {
    let position = positions.get(chainSeq);
    if (position === undefined) {
      positions.set(chainSeq, (position = { versions: [], damaged: false }));
    }
    return position;
  };
  let nameless = false;
  for (const { key, records, damaged } of contents) {
    for (const record of records) {
      // A heartbeat of another epoch belongs to that epoch's check.
      if (record.epoch !== epoch) continue;
      const position = at(record.chainSeq);
      position.versions.push(record.chainHash);
      position.damaged ||= damaged;
    }
    if (damaged && records.length === 0) {
      const chainSeq = positionOfKey(key);
      if (chainSeq === null) nameless = true;
      else at(chainSeq).damaged = true;
    }
  }
  return [
    ...[...positions]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([chainSeq, position]) => ({ chainSeq, ...position })),
    ...(nameless ? [{ chainSeq: null, versions: [], damaged: true }] : []),
  ];
}

/** `work`, or the signal's reason when that comes first. */
function beforeAbort<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new AnchorStoreUnavailableError('TimeoutError'));
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

/** The store understood the request and will not give this object; asking again would not help. */
function isRefusal(error: unknown): boolean {
  if (!(error instanceof S3ServiceException) || CREDENTIAL_REFUSALS.includes(error.name)) {
    return false;
  }
  const status = error.$metadata.httpStatusCode;
  return status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429;
}

/** Keeps the error's name only: a message can carry a key, a bucket or a request id. */
function unavailable(error: unknown): AnchorStoreUnavailableError {
  if (error instanceof AnchorStoreUnavailableError) return error;
  const name = error instanceof Error ? error.name : '';
  return new AnchorStoreUnavailableError(/^[A-Za-z]{1,64}$/.test(name) ? name : 'Unknown');
}
