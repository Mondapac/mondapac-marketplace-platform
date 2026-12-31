import {
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { Clock, ContentHash, MarketId } from '@mondapac/shared-kernel';
import {
  anchorKey,
  checkpointKey,
  checkpointPrefix,
  dateOfKey,
  decodeAnchor,
  encodeAnchor,
  encodeVerified,
  epochOfGenesisKey,
  genesisKey,
  genesisPrefix,
  heartbeatKey,
  heartbeatPrefix,
  MAX_ANCHOR_BYTES,
  positionOfKey,
  utcDate,
  verifiedKey,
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
  type ReadEpoch,
  type StoredAnchor,
  type StoredGeneses,
  type StoredGenesis,
  type VerifiedChain,
} from './anchor-sink';
import { ANCHOR_SEND_MS, RECENT_ANCHOR_DAYS } from './audit-chain-policy';

// The outside copy of the audit chain (docs/design/domain/platform-audit.md 8, ADR-0032 decision
// 2): a versioned S3 bucket with Object Lock, whose default retention is in compliance mode. It
// is not the ObjectStore port: that one cannot list versions, and this bucket has credentials of
// its own. Two of them: the sink's may only put, the source's may only list and get versions.

/** One attempt of a request. The abort signals below also end the retries. */
const ATTEMPT_TIMEOUT_MS = 4_000;

/** The limits of reading the anchors of one Market back. */
export interface AnchorReadLimits {
  /** The whole reading; what is not read by then is missing. */
  readonly readMs: number;
  /** The part every reading does again, the last days: planted objects there leave time for the rest. */
  readonly recentMs: number;
  /** The most versions listed in that part. The sealer writes about 25 checkpoints a day. */
  readonly recentVersions: number;
  /** One request, its answer read to the end: a stalled one must not use up the rest. */
  readonly requestMs: number;
  /**
   * Versions listed at once. A full reading keeps its place after each page, so a page must end
   * within the reading even when every request in it runs into its limit.
   */
  readonly pageSize: number;
}

export const ANCHOR_READ_LIMITS: AnchorReadLimits = Object.freeze({
  readMs: 180_000,
  recentMs: 60_000,
  recentVersions: 2_000,
  requestMs: 10_000,
  pageSize: 250,
});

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

  /** One already there for this hour is as good; the monitor looks at what is in it. */
  async verified(chain: VerifiedChain): Promise<void> {
    const signal = AbortSignal.timeout(ANCHOR_SEND_MS);
    await this.putNew(verifiedKey(chain.marketId, chain.at), encodeVerified(chain), signal);
  }

  /** The same text there already is a command that was run again. */
  async genesis(marketId: MarketId, epoch: number, text: string): Promise<void> {
    const key = genesisKey(marketId, epoch);
    const signal = AbortSignal.timeout(ANCHOR_SEND_MS);
    if (await this.putNew(key, text, signal)) return;
    const { texts, damaged } = await this.stored.genesis(key, signal);
    if (damaged || texts.some((stored) => stored !== text)) throw new AnchorConflictError();
  }

  /** One line of the operator log, under a key that nothing else has. */
  async line(key: string, text: string): Promise<void> {
    if (!(await this.putNew(key, text, AbortSignal.timeout(ANCHOR_SEND_MS)))) {
      throw new AnchorConflictError();
    }
  }

  private async put(kind: AnchorKind, anchor: ChainAnchor): Promise<void> {
    const key = anchorKey(kind, anchor);
    const signal = AbortSignal.timeout(ANCHOR_SEND_MS);
    if (await this.putNew(key, encodeAnchor(kind, anchor), signal)) return;
    const { records, damaged } = await this.stored.read(anchor.marketId, key, signal);
    if (damaged || !records.every((record) => agrees(kind, record, anchor))) {
      throw new AnchorConflictError();
    }
  }

  /** False when the key is taken. */
  private async putNew(key: string, body: string, signal: AbortSignal): Promise<boolean> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: body,
      ContentType: 'application/json',
      // S3 refuses a put into a bucket with a default retention that carries no checksum.
      ChecksumAlgorithm: 'SHA256',
      IfNoneMatch: '*',
    });
    try {
      await this.client.send(command, { abortSignal: signal });
      return true;
    } catch (error) {
      if (!(error instanceof S3ServiceException) || error.$metadata.httpStatusCode !== 412) {
        // Also a 409, a write racing this one: the sealer sends again.
        throw unavailable(error);
      }
      return false;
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
  readonly records: readonly DatedRecord[];
  readonly damaged: boolean;
  /** The oldest of its versions; null when the store named none. */
  readonly written: number | null;
}

/** A stored version, and when the store took it (epoch milliseconds). */
type DatedRecord = AnchorRecord & { readonly written: number };

interface ListedVersion {
  readonly id: string;
  readonly size: number;
  readonly written: Date;
}

interface Listed {
  readonly versions: readonly ListedVersion[];
  /** A delete marker lies on it, or far too many versions: neither is the sealer's. */
  readonly deleted: boolean;
}

interface Page {
  readonly listed: ReadonlyMap<string, Listed>;
  /** Null after the last page. */
  readonly next: Marker | null;
  readonly count: number;
}

/** One reading: its deadline, and what went wrong in it. */
interface Reading {
  /** The newest epoch there is; an anchor of a later one is not the sealer's. */
  readonly newest: number;
  readonly signal: AbortSignal;
  /** Versions already read, so that a full reading does not fetch the recent ones twice. */
  readonly seen: Set<string>;
  /** The first object the store gave; proves at the end that the credential still reads. */
  given: { readonly key: string; readonly version: ListedVersion } | null;
  /** Failures that are the store's, not an object's. */
  failed: number;
  /** Objects the store said no to: damaged when the credential reads, else missing. */
  readonly refused: { readonly key: string; readonly reason: string }[];
  missing: string | null;
}

/** The last thing of a listing that was read: the next page starts after it. */
interface Marker {
  readonly key: string;
  readonly versionId?: string | undefined;
}

/** How far the full reading of a Market and epoch came; it can take several runs. */
interface Round {
  /** Index of the prefix being read, and the place in it. */
  prefix: number;
  after: Marker | null;
  /** Something before this place could not be read, so the round does not end complete. */
  gap: string | null;
}

/**
 * Reads anchors back, every version of every key; it needs the rights to list and get versions.
 *
 * Whoever holds the write credential can put anything beside the anchors, and nobody can take it
 * away again. So no object can stop a reading, and no number of them can hide the real anchors:
 * - Every reading starts with the heartbeats of the last days, by their exact keys, and the
 *   checkpoints since the oldest of them, with a time limit and a cap of their own.
 * - A full reading then goes through all anchors in pages. When its time ends it is incomplete
 *   (`ReadingContinues`), and the next full one of this process goes on at that place.
 * - An object that the store refuses to give, while it gives others, is damaged.
 * - What was read is always answered.
 */
export class S3AnchorSource implements AnchorSource {
  private readonly logger = new Logger('AuditAnchor');
  private readonly rounds = new Map<string, Round>();
  /** The rounds that a full reading of this process is going on with now. */
  private readonly underWay = new Set<string>();
  private readonly limits: AnchorReadLimits;

  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly clock: Clock,
    limits: Partial<AnchorReadLimits> = {},
  ) {
    this.limits = { ...ANCHOR_READ_LIMITS, ...limits };
  }

  async anchors(
    marketId: MarketId,
    { number: epoch, newest }: ReadEpoch,
    scope: AnchorScope,
  ): Promise<AnchorReading> {
    const startedAt = performance.now();
    const reading: Reading = {
      newest,
      signal: AbortSignal.timeout(this.limits.readMs),
      seen: new Set(),
      given: null,
      failed: 0,
      refused: [],
      missing: null,
    };
    const recent = await this.recent(marketId, epoch, reading);
    const contents = recent.contents;
    if (scope === 'all') contents.push(...(await this.everything(marketId, epoch, reading)));
    else if (!recent.complete) reading.missing ??= 'TooManyRecentAnchors';
    contents.push(...(await this.refusedOnes(marketId, epoch, reading)));
    // Shows on the real bucket how long a reading takes (runbook audit-anchor.md).
    this.logger.log({
      msg: 'audit.anchor.read',
      marketId,
      epoch,
      scope,
      versions: reading.seen.size,
      ms: Math.round(performance.now() - startedAt),
      missing: reading.missing,
    });
    return { anchors: byPosition(epoch, contents), missing: reading.missing };
  }

  /** One listing: an operator opens an epoch after a disaster, not hundreds of them. */
  async geneses(marketId: MarketId): Promise<StoredGeneses> {
    const signal = AbortSignal.timeout(this.limits.recentMs);
    try {
      const { listed, next } = await this.page(genesisPrefix(marketId), null, signal);
      const byEpoch = new Map<number, StoredGenesis>();
      let stray = next !== null;
      for (const [key, { versions, deleted }] of listed) {
        const epoch = epochOfGenesisKey(key);
        if (epoch === null) stray = true;
        else byEpoch.set(epoch, await this.genesisOf(key, versions, deleted, signal));
      }
      return { byEpoch, stray };
    } catch (error) {
      throw unavailable(error);
    }
  }

  /** Everything stored under one genesis key. */
  async genesis(key: string, signal: AbortSignal): Promise<StoredGenesis> {
    try {
      const { versions, deleted } = await this.versionsOf(key, signal);
      if (versions.length === 0) throw new AnchorStoreUnavailableError('AnchorNotListed');
      return await this.genesisOf(key, versions, deleted, signal);
    } catch (error) {
      throw unavailable(error);
    }
  }

  private async genesisOf(
    key: string,
    versions: readonly ListedVersion[],
    deleted: boolean,
    signal: AbortSignal,
  ): Promise<StoredGenesis> {
    const texts: string[] = [];
    let damaged = deleted;
    for (const version of versions) {
      if (version.size > MAX_ANCHOR_BYTES) damaged = true;
      else texts.push(await this.text(key, version, signal));
    }
    return { texts, damaged };
  }

  /** The versions of exactly `key`, within the caller's deadline. Rejects when one is missing. */
  async read(marketId: MarketId, key: string, signal: AbortSignal): Promise<KeyContent> {
    try {
      const { versions, deleted } = await this.versionsOf(key, signal);
      if (versions.length === 0) throw new AnchorStoreUnavailableError('AnchorNotListed');
      const records: DatedRecord[] = [];
      let damaged = deleted;
      for (const version of versions) {
        try {
          // Of any epoch: the sink compares it with what it sends.
          const record = await this.record(marketId, key, version, signal);
          if (record === null) damaged = true;
          else records.push(record);
        } catch (error) {
          // AccessDenied can also be the credential's: the verifier tells the two apart.
          if (!isRefusal(error) || unavailable(error).reason === 'AccessDenied') throw error;
          damaged = true;
        }
      }
      return { key, records, damaged, written: oldest(versions) };
    } catch (error) {
      throw unavailable(error);
    }
  }

  /**
   * The anchors of the last days. `complete` is false when there are more checkpoints than the cap
   * or the time allows: far more than the sealer writes.
   */
  private async recent(
    marketId: MarketId,
    epoch: number,
    reading: Reading,
  ): Promise<{ contents: KeyContent[]; complete: boolean }> {
    const signal = AbortSignal.any([reading.signal, AbortSignal.timeout(this.limits.recentMs)]);
    const today = utcDate(this.clock.now());
    const dates = new Map<string, Listed>();
    // From tomorrow's on: one planted ahead of its day is found before the sealer meets it.
    const keys = Array.from({ length: RECENT_ANCHOR_DAYS + 2 }, (_, index) =>
      heartbeatKey(marketId, today.add({ days: 1 }).subtract({ days: index })),
    );
    await Promise.all(
      keys.map(async (key) => {
        try {
          const listed = await this.versionsOf(key, this.requestSignal(signal));
          if (listed.versions.length > 0 || listed.deleted) dates.set(key, listed);
        } catch (error) {
          reading.missing ??= unavailable(error).reason;
        }
      }),
    );
    const { contents } = await this.contents(marketId, dates, reading, signal);

    // The recent checkpoints start at the oldest recent heartbeat. Without one (a new chain, or
    // heartbeats that stopped) they start at the first checkpoint there is.
    let from: bigint | null = null;
    for (const { records } of contents) {
      for (const record of records) {
        if (record.epoch === epoch && (from === null || record.chainSeq < from)) {
          from = record.chainSeq;
        }
      }
    }
    const listed = new Map<string, Listed>();
    let after: Marker | null =
      from === null ? null : { key: checkpointKey(marketId, epoch, from - 1n) };
    let complete = false;
    try {
      for (let count = 0; !complete && count < this.limits.recentVersions;) {
        const page = await this.page(checkpointPrefix(marketId, epoch), after, signal);
        for (const [key, entry] of page.listed) add(listed, key, entry);
        count += page.count;
        after = page.next;
        complete = after === null;
      }
    } catch (error) {
      reading.missing ??= unavailable(error).reason;
    }
    const checkpoints = await this.contents(marketId, listed, reading, signal);
    contents.push(...checkpoints.contents);
    return { contents, complete: complete && checkpoints.complete };
  }

  /**
   * One full reading at a time for a Market and epoch: two would move the same {@link Round}, and
   * each would call complete what the other had read. The second one answers `Busy`.
   */
  private async everything(
    marketId: MarketId,
    epoch: number,
    reading: Reading,
  ): Promise<KeyContent[]> {
    const id = checkpointPrefix(marketId, epoch);
    if (this.underWay.has(id)) {
      reading.missing ??= 'Busy';
      return [];
    }
    this.underWay.add(id);
    try {
      return await this.goOn(id, marketId, epoch, reading);
    } finally {
      this.underWay.delete(id);
    }
  }

  /** Every heartbeat and checkpoint from where the last full reading stopped, page by page. */
  private async goOn(
    id: string,
    marketId: MarketId,
    epoch: number,
    reading: Reading,
  ): Promise<KeyContent[]> {
    const prefixes = [heartbeatPrefix(marketId), checkpointPrefix(marketId, epoch)];
    const round = this.rounds.get(id) ?? { prefix: 0, after: null, gap: null };
    this.rounds.set(id, round);
    const contents: KeyContent[] = [];
    while (round.prefix < prefixes.length) {
      const failedBefore = reading.failed;
      let page: Page;
      try {
        page = await this.page(prefixes[round.prefix]!, round.after, reading.signal);
      } catch (error) {
        reading.missing ??= reading.signal.aborted ? 'ReadingContinues' : unavailable(error).reason;
        return contents;
      }
      const read = await this.contents(marketId, page.listed, reading, reading.signal);
      contents.push(...read.contents);
      if (!read.complete) {
        reading.missing ??= 'ReadingContinues';
        return contents;
      }
      if (reading.failed > failedBefore) round.gap ??= reading.missing;
      round.after = page.next;
      if (page.next === null) round.prefix += 1;
    }
    this.rounds.delete(id);
    reading.missing ??= round.gap;
    return contents;
  }

  /**
   * The content of each listed version that can be read, the newest first, because a rewritten
   * chain differs from every anchor after the change. `complete` is false when the time ended or
   * the store is down.
   */
  private async contents(
    marketId: MarketId,
    listing: ReadonlyMap<string, Listed>,
    reading: Reading,
    signal: AbortSignal,
  ): Promise<{ contents: KeyContent[]; complete: boolean }> {
    const listed = [...listing].reverse();
    const contents: KeyContent[] = [];
    let next = 0;
    let complete = true;
    const worker = async (): Promise<void> => {
      for (let index = next++; index < listed.length; index = next++) {
        if (
          signal.aborted ||
          (reading.given === null && reading.failed >= FAILURES_WITHOUT_ANSWER)
        ) {
          complete = false;
          return;
        }
        const [key, { versions, deleted }] = listed[index]!;
        const unseen = versions.filter(({ id }) => !reading.seen.has(versionKey(key, id)));
        if (versions.length > 0 && unseen.length === 0) continue;
        const records: DatedRecord[] = [];
        let damaged = deleted;
        for (const version of unseen) {
          try {
            const record = await this.record(marketId, key, version, signal, () => {
              reading.given ??= { key, version };
            });
            if (record === null || record.epoch > reading.newest) damaged = true;
            else records.push(record);
          } catch (error) {
            // Cut off by the end of the time, not by the store: read again in the next part.
            if (signal.aborted) {
              complete = false;
              continue;
            }
            const { reason } = unavailable(error);
            if (isRefusal(error)) {
              reading.refused.push({ key, reason });
            } else {
              // Not seen: a full reading that started with it here asks again, and notes the gap.
              reading.failed += 1;
              reading.missing ??= reason;
              continue;
            }
          }
          reading.seen.add(versionKey(key, version.id));
        }
        contents.push({ key, records, damaged, written: oldest(versions) });
      }
    };
    await Promise.all(Array.from({ length: READ_CONCURRENCY }, worker));
    return { contents, complete };
  }

  /**
   * What the refusals of a reading mean. When an object given before is given again now, the
   * credential reads and the refused objects are wrong (an archive class, a foreign encryption
   * key): damaged. Otherwise the right to read is gone, perhaps on the way: missing.
   */
  private async refusedOnes(
    marketId: MarketId,
    epoch: number,
    reading: Reading,
  ): Promise<KeyContent[]> {
    const [first] = reading.refused;
    if (first === undefined) return [];
    if (reading.given !== null) {
      const { key, version } = reading.given;
      try {
        // Its own time: a reading that used all of its own must still be able to tell.
        await this.record(marketId, key, version, AbortSignal.timeout(this.limits.requestMs));
        return reading.refused.map((refused) => ({
          key: refused.key,
          records: [],
          damaged: true,
          written: null,
        }));
      } catch {
        // The reason of the refusals below says more.
      }
    }
    reading.missing ??= first.reason;
    const round = this.rounds.get(checkpointPrefix(marketId, epoch));
    if (round !== undefined) round.gap ??= first.reason;
    return [];
  }

  /** What is stored under exactly `key`; longer keys with the same beginning are not this anchor. */
  private async versionsOf(key: string, signal: AbortSignal): Promise<Listed> {
    const command = new ListObjectVersionsCommand({
      Bucket: this.bucket,
      Prefix: key,
      MaxKeys: MAX_VERSIONS_OF_KEY + 1,
    });
    const page = await this.client.send(command, { abortSignal: signal });
    const versions = (page.Versions ?? []).filter((version) => version.Key === key);
    return {
      versions: versions.slice(0, MAX_VERSIONS_OF_KEY).map(listedVersion),
      deleted:
        versions.length > MAX_VERSIONS_OF_KEY ||
        (page.DeleteMarkers ?? []).some((marker) => marker.Key === key),
    };
  }

  /** The next keys under `prefix`, in their order. */
  private async page(prefix: string, after: Marker | null, signal: AbortSignal): Promise<Page> {
    const command = new ListObjectVersionsCommand({
      Bucket: this.bucket,
      Prefix: prefix,
      KeyMarker: after?.key,
      VersionIdMarker: after?.versionId,
      MaxKeys: this.limits.pageSize,
    });
    const page = await this.client.send(command, { abortSignal: this.requestSignal(signal) });
    const listed = new Map<string, Listed>();
    const versions = page.Versions ?? [];
    const markers = page.DeleteMarkers ?? [];
    for (const version of versions) {
      add(listed, version.Key ?? prefix, { versions: [listedVersion(version)], deleted: false });
    }
    for (const marker of markers) {
      add(listed, marker.Key ?? prefix, { versions: [], deleted: true });
    }
    let next: Marker | null = null;
    if (page.IsTruncated === true) {
      const { NextKeyMarker: key, NextVersionIdMarker: versionId } = page;
      // A listing cut short must never pass for a complete one, nor go round in circles.
      if (key === undefined || (key === after?.key && versionId === after.versionId)) {
        throw new AnchorStoreUnavailableError('IncompleteListing');
      }
      next = { key, versionId };
    }
    return { listed, next, count: versions.length + markers.length };
  }

  private requestSignal(signal: AbortSignal): AbortSignal {
    return AbortSignal.any([signal, AbortSignal.timeout(this.limits.requestMs)]);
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
  ): Promise<DatedRecord | null> {
    if (positionOfKey(key) === null && dateOfKey(key) === null) return null;
    if (version.size > MAX_ANCHOR_BYTES || !writtenOnItsDate(key, version.written)) return null;
    const text = await this.text(key, version, signal);
    given?.();
    const record = decodeAnchor(marketId, key, text);
    return record === null ? null : { ...record, written: version.written.getTime() };
  }

  private async text(key: string, version: ListedVersion, signal: AbortSignal): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      VersionId: version.id,
    });
    const request = this.requestSignal(signal);
    const { Body } = await this.client.send(command, { abortSignal: request });
    if (Body === undefined) throw new AnchorStoreUnavailableError('EmptyAnswer');
    // The client's own time limits end with the headers; this one covers the content too.
    return beforeAbort(request, Body.transformToString());
  }
}

function oldest(versions: readonly ListedVersion[]): number | null {
  return versions.length === 0
    ? null
    : Math.min(...versions.map(({ written }) => written.getTime()));
}

function versionKey(key: string, versionId: string): string {
  return `${key} ${versionId}`;
}

/** Adds to `listed` what a page says about `key`: one key can lie on two pages. */
function add(listed: Map<string, Listed>, key: string, { versions, deleted }: Listed): void {
  const before = listed.get(key);
  listed.set(key, {
    versions: [...(before?.versions ?? []), ...versions],
    deleted: deleted || before?.deleted === true,
  });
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
  const positions = new Map<
    bigint,
    { versions: ContentHash[]; damaged: boolean; written: number }
  >();
  const at = (chainSeq: bigint, written: number | null) => {
    let position = positions.get(chainSeq);
    if (position === undefined) {
      positions.set(chainSeq, (position = { versions: [], damaged: false, written: Infinity }));
    }
    position.written = Math.min(position.written, written ?? 0);
    return position;
  };
  let nameless = false;
  for (const { key, records, damaged, written } of contents) {
    for (const record of records) {
      // A heartbeat of another epoch belongs to that epoch's check.
      if (record.epoch !== epoch) continue;
      const position = at(record.chainSeq, record.written);
      position.versions.push(record.chainHash);
      position.damaged ||= damaged;
    }
    if (damaged && records.length === 0) {
      const chainSeq = positionOfKey(key);
      if (chainSeq === null) nameless = true;
      else at(chainSeq, written).damaged = true;
    }
  }
  return [
    ...[...positions]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([chainSeq, { versions, damaged, written }]) => ({
        chainSeq,
        versions,
        damaged,
        writtenAt: Temporal.Instant.fromEpochMilliseconds(written),
      })),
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
