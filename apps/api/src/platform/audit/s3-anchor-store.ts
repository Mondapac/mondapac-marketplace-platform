import {
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import type { Clock, ContentHash, MarketId } from '@mondapac/shared-kernel';
import {
  anchorKey,
  checkpointKey,
  checkpointPrefix,
  decodeAnchor,
  encodeAnchor,
  heartbeatKey,
  heartbeatPrefix,
  MAX_ANCHOR_BYTES,
  utcDate,
  type AnchorKind,
  type AnchorRecord,
} from './anchor-object';
import {
  AnchorConflictError,
  AnchorStoreUnavailableError,
  type AnchorScope,
  type AnchorSink,
  type AnchorSource,
  type ChainAnchor,
  type StoredAnchor,
} from './anchor-sink';
import { RECENT_ANCHOR_DAYS } from './audit-chain-policy';

// The outside copy of the audit chain (docs/design/domain/platform-audit.md 8, ADR-0032 decision
// 2): a versioned S3 bucket with Object Lock, whose default retention is in compliance mode. It
// is not the ObjectStore port: that one cannot list versions, and this bucket has credentials of
// its own. Two of them: the sink's may only put, the source's may only list and get versions.

/** One request, its retries included. The sealer waits for a send, so it is short. */
const REQUEST_TIMEOUT_MS = 10_000;
/** Reading every anchor of a Market back; past it the verification goes on without them. */
const READ_TIMEOUT_MS = 180_000;
/** Objects read at once. */
const READ_CONCURRENCY = 16;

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
      await this.client.send(command, { abortSignal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      return;
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412) {
        // Also a 409, a write racing this one: the sealer sends again.
        throw unavailable(error);
      }
    }
    const { records, damaged } = await this.stored.read(anchor.marketId, key);
    if (damaged || !records.every((record) => agrees(kind, record, anchor))) {
      throw new AnchorConflictError();
    }
  }
}

/**
 * Whether the stored anchor allows the one being sent. A checkpoint must be the same. The
 * heartbeat of a date may name another position, because the chain grows during the day; at the
 * same position it must be the same. A head that went backwards is the verifier's to find: here
 * it could also be another worker that was a moment faster.
 */
function agrees(kind: AnchorKind, stored: AnchorRecord, sent: ChainAnchor): boolean {
  const samePlace = stored.epoch === sent.epoch && stored.chainSeq === sent.chainSeq;
  if (!samePlace) return kind === 'heartbeat';
  return stored.chainHash === sent.chainHash && stored.hashVersion === sent.hashVersion;
}

/** Everything stored under one key. */
interface KeyContent {
  readonly key: string;
  readonly records: readonly AnchorRecord[];
  /** An unreadable version, or a delete marker: nobody deletes an anchor. */
  readonly damaged: boolean;
}

interface KeyVersions {
  readonly versions: { readonly id: string; readonly size: number }[];
  deleted: boolean;
}

/** Reads anchors back, every version of every key; it needs the rights to list and get versions. */
export class S3AnchorSource implements AnchorSource {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly clock: Clock,
  ) {}

  async anchors(
    marketId: MarketId,
    epoch: number,
    scope: AnchorScope,
  ): Promise<readonly StoredAnchor[]> {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const heartbeats = await this.contents(
      marketId,
      heartbeatPrefix(marketId),
      scope === 'all'
        ? null
        : heartbeatKey(
            marketId,
            utcDate(this.clock.now()).subtract({ days: RECENT_ANCHOR_DAYS + 1 }),
          ),
      signal,
    );
    // The recent checkpoints start at the oldest recent heartbeat. Without one (a new chain, or
    // heartbeats that stopped) every checkpoint is read.
    const from =
      scope === 'all'
        ? null
        : heartbeats
            .flatMap((content) => content.records)
            .filter((record) => record.epoch === epoch)
            .reduce<bigint | null>(
              (lowest, { chainSeq }) => (lowest === null || chainSeq < lowest ? chainSeq : lowest),
              null,
            );
    const checkpoints = await this.contents(
      marketId,
      checkpointPrefix(marketId, epoch),
      from === null ? null : checkpointKey(marketId, epoch, from - 1n),
      signal,
    );
    return byPosition(epoch, [...checkpoints, ...heartbeats]);
  }

  /** Everything stored under exactly `key`. */
  async read(marketId: MarketId, key: string): Promise<KeyContent> {
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
    const found = (await this.contents(marketId, key, null, signal)).find((c) => c.key === key);
    // The store has just said that the key exists.
    if (found === undefined) throw new AnchorStoreUnavailableError('AnchorNotListed');
    return found;
  }

  /** Every key under `prefix` after `after`, with the content of each of its versions. */
  private async contents(
    marketId: MarketId,
    prefix: string,
    after: string | null,
    signal: AbortSignal,
  ): Promise<KeyContent[]> {
    const listed = [...(await this.list(prefix, after, signal))];
    const contents: KeyContent[] = [];
    let next = 0;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < listed.length; index = next++) {
        const [key, { versions, deleted }] = listed[index]!;
        const records: AnchorRecord[] = [];
        let damaged = deleted;
        for (const { id, size } of versions) {
          const record =
            size > MAX_ANCHOR_BYTES
              ? null
              : decodeAnchor(marketId, key, await this.get(key, id, signal));
          if (record === null) damaged = true;
          else records.push(record);
        }
        contents[index] = { key, records, damaged };
      }
    };
    await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
    return contents;
  }

  private async list(
    prefix: string,
    after: string | null,
    signal: AbortSignal,
  ): Promise<Map<string, KeyVersions>> {
    const keys = new Map<string, KeyVersions>();
    const at = (key: string): KeyVersions => {
      let entry = keys.get(key);
      if (entry === undefined) keys.set(key, (entry = { versions: [], deleted: false }));
      return entry;
    };
    let keyMarker = after ?? undefined;
    let versionIdMarker: string | undefined;
    for (;;) {
      const command = new ListObjectVersionsCommand({
        Bucket: this.bucket,
        Prefix: prefix,
        KeyMarker: keyMarker,
        VersionIdMarker: versionIdMarker,
      });
      const page = await this.send(signal, (options) => this.client.send(command, options));
      for (const { Key, VersionId, Size } of page.Versions ?? []) {
        if (Key === undefined || VersionId === undefined || Size === undefined) {
          throw new AnchorStoreUnavailableError('IncompleteListing');
        }
        at(Key).versions.push({ id: VersionId, size: Size });
      }
      for (const { Key } of page.DeleteMarkers ?? []) {
        if (Key !== undefined) at(Key).deleted = true;
      }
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
  }

  private async get(key: string, versionId: string, signal: AbortSignal): Promise<string> {
    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key, VersionId: versionId });
    return this.send(signal, async (options) => {
      const { Body } = await this.client.send(command, options);
      if (Body === undefined) throw new AnchorStoreUnavailableError('EmptyAnswer');
      return Body.transformToString();
    });
  }

  private async send<T>(
    signal: AbortSignal,
    request: (options: { abortSignal: AbortSignal }) => Promise<T>,
  ): Promise<T> {
    try {
      return await request({
        abortSignal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      });
    } catch (error) {
      throw unavailable(error);
    }
  }
}

/** One entry per position, over its checkpoint and any heartbeat that named it. */
function byPosition(epoch: number, contents: readonly KeyContent[]): StoredAnchor[] {
  const positions = new Map<bigint, { versions: ContentHash[]; damaged: boolean }>();
  let nameless = false;
  for (const { records, damaged } of contents) {
    if (damaged && records.length === 0) nameless = true;
    for (const record of records) {
      // A heartbeat of another epoch belongs to that epoch's check.
      if (record.epoch !== epoch) continue;
      const position = positions.get(record.chainSeq) ?? { versions: [], damaged: false };
      position.versions.push(record.chainHash);
      position.damaged ||= damaged;
      positions.set(record.chainSeq, position);
    }
  }
  return [
    ...[...positions].map(([chainSeq, position]) => ({ chainSeq, ...position })),
    ...(nameless ? [{ chainSeq: null, versions: [], damaged: true }] : []),
  ];
}

/** Keeps the error's name only: a message can carry a key, a bucket or a request id. */
function unavailable(error: unknown): AnchorStoreUnavailableError {
  if (error instanceof AnchorStoreUnavailableError) return error;
  const name = error instanceof Error ? error.name : '';
  return new AnchorStoreUnavailableError(/^[A-Za-z]{1,64}$/.test(name) ? name : 'Unknown');
}
