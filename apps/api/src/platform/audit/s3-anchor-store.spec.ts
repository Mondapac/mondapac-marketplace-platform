import {
  GetObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
} from '@aws-sdk/client-s3';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { mockClient } from 'aws-sdk-client-mock';
import { TEST_MARKETS, testMarketId } from '../../../test/support/test-config';
import {
  anchorKey,
  genesisKey,
  operatorLogKey,
  encodeAnchor,
  type AnchorKind,
} from './anchor-object';
import type { AnchorReading, ChainAnchor } from './anchor-sink';
import { chainHashText } from './audit-hash';
import { S3AnchorSink, S3AnchorSource, type AnchorReadLimits } from './s3-anchor-store';

// The S3 anchor store on an in-memory versioned bucket: which requests it sends and what it makes
// of the answers. That a real server answers so is test/anchor/s3-anchor-store.anchor-spec.ts.

const BUCKET = 'audit-anchors-test';
const NOW = Temporal.Instant.from('2026-10-08T06:00:00Z');
const hashOf = (byte: number) => chainHashText(new Uint8Array(32).fill(byte));
const refusal = (name: string, status: number) =>
  new S3ServiceException({ name, $fault: 'client', $metadata: { httpStatusCode: status } });

/** A versioned bucket: the conditional put, version listings in pages of two, reads by version. */
class Bucket {
  readonly versions: { key: string; id: string; body: string; written: Date }[] = [];
  readonly markers: string[] = [];
  readonly gets: string[] = [];

  /** Keys the store refuses to give. */
  readonly refuses = new Map<string, S3ServiceException>();
  /** Keys whose content never ends. */
  readonly stalls = new Set<string>();
  /** After this many reads no content ends any more. */
  readsUntilStall = Infinity;

  add(key: string, body: string, written = NOW): void {
    this.versions.push({
      key,
      id: `v${String(this.versions.length + 1).padStart(6, '0')}`,
      body,
      written: new Date(written.epochMilliseconds),
    });
  }

  serve(mock: ReturnType<typeof mockClient>): void {
    mock.on(PutObjectCommand).callsFake((input: { Key: string; Body: string }) => {
      if (this.versions.some((v) => v.key === input.Key) && !this.markers.includes(input.Key)) {
        throw refusal('PreconditionFailed', 412);
      }
      this.add(input.Key, input.Body);
      return {};
    });
    mock
      .on(ListObjectVersionsCommand)
      .callsFake(
        (input: {
          Prefix: string;
          KeyMarker?: string;
          VersionIdMarker?: string;
          MaxKeys?: number;
        }) => {
          const all = this.versions
            .filter((v) => v.key.startsWith(input.Prefix))
            .sort((a, b) => (a.key === b.key ? (a.id < b.id ? -1 : 1) : a.key < b.key ? -1 : 1))
            .filter(
              (v) =>
                input.KeyMarker === undefined ||
                v.key > input.KeyMarker ||
                (v.key === input.KeyMarker &&
                  input.VersionIdMarker !== undefined &&
                  v.id > input.VersionIdMarker),
            );
          const page = all.slice(0, input.MaxKeys ?? 2);
          const last = page.at(-1);
          return {
            Versions: page.map((v) => ({
              Key: v.key,
              VersionId: v.id,
              Size: v.body.length,
              LastModified: v.written,
            })),
            DeleteMarkers: this.markers
              .filter((key) => page.some((v) => v.key === key))
              .map((Key) => ({ Key, VersionId: 'm' })),
            IsTruncated: all.length > page.length,
            ...(all.length > page.length
              ? { NextKeyMarker: last?.key, NextVersionIdMarker: last?.id }
              : {}),
          };
        },
      );
    mock.on(GetObjectCommand).callsFake((input: { Key: string; VersionId: string }) => {
      this.gets.push(input.Key);
      const refused = this.refuses.get(input.Key);
      if (refused !== undefined) throw refused;
      if (this.stalls.has(input.Key) || this.gets.length > this.readsUntilStall) {
        return { Body: { transformToString: () => new Promise<string>(() => undefined) } };
      }
      const found = this.versions.find((v) => v.key === input.Key && v.id === input.VersionId);
      return { Body: { transformToString: () => Promise.resolve(found!.body) } };
    });
  }
}

/** A reading without the dates, which have a test of their own. */
async function undated(reading: Promise<AnchorReading>) {
  const { anchors, missing } = await reading;
  return {
    anchors: anchors.map(({ chainSeq, versions, damaged }) => ({ chainSeq, versions, damaged })),
    missing,
  };
}

describe.each(TEST_MARKETS)('S3 anchor store for market %s', (code) => {
  const marketId = testMarketId(code);
  const mock = mockClient(S3Client);
  let bucket: Bucket;
  let source: S3AnchorSource;
  let sink: S3AnchorSink;

  const anchorAt = (chainSeq: bigint, over: Partial<ChainAnchor> = {}): ChainAnchor => ({
    marketId,
    epoch: 1,
    chainSeq,
    chainHash: hashOf(Number(chainSeq)),
    hashVersion: 1,
    at: NOW,
    ...over,
  });
  // Pages of two, so every reading below also proves the paging.
  const sourceWith = (limits: Partial<AnchorReadLimits>) =>
    new S3AnchorSource(new S3Client({ region: 'ap-southeast-2' }), BUCKET, new FixedClock(NOW), {
      pageSize: 2,
      ...limits,
    });
  const store = (kind: AnchorKind, anchor: ChainAnchor) =>
    bucket.add(anchorKey(kind, anchor), encodeAnchor(kind, anchor), anchor.at);

  beforeEach(() => {
    mock.reset();
    bucket = new Bucket();
    bucket.serve(mock);
    const client = new S3Client({ region: 'ap-southeast-2' });
    source = sourceWith({});
    sink = new S3AnchorSink(client, BUCKET, source);
  });
  afterAll(() => mock.restore());

  describe('writes', () => {
    it('only when the key is free, with a checksum and no retention header', async () => {
      await sink.checkpoint(anchorAt(3n));

      const input = mock.commandCalls(PutObjectCommand)[0]!.args[0].input;
      expect(input).toEqual({
        Bucket: BUCKET,
        Key: `audit-anchors/${code}/1/0000000000000000003`,
        Body: encodeAnchor('checkpoint', anchorAt(3n)),
        ContentType: 'application/json',
        ChecksumAlgorithm: 'SHA256',
        IfNoneMatch: '*',
      });
    });

    it('a clean full verification under its hour, once', async () => {
      const chain = {
        marketId,
        epoch: 1,
        chainSeq: 3n,
        at: Temporal.Instant.from('2026-10-08T06:12:00Z'),
      };
      await sink.verified(chain);
      await sink.verified({ ...chain, at: chain.at.add({ minutes: 9 }) });
      expect(bucket.versions.map(({ key }) => key)).toEqual([
        `audit-anchors/${marketId}/verified/2026-10-08T06`,
      ]);
      expect(JSON.parse(bucket.versions[0]!.body)).toMatchObject({
        kind: 'verified',
        marketId,
        chainSeq: '3',
      });
    });

    it('takes the same checkpoint sent again as stored, also at another time', async () => {
      await sink.checkpoint(anchorAt(3n));
      await sink.checkpoint(anchorAt(3n, { at: NOW.add({ seconds: 5 }) }));
      expect(bucket.versions).toHaveLength(1);
    });

    it.each([
      ['another hash', { chainHash: hashOf(9) }],
      ['another hash version', { hashVersion: 2 }],
    ])('refuses a checkpoint whose key holds %s', async (_name, other) => {
      store('checkpoint', anchorAt(3n, other));
      await expect(sink.checkpoint(anchorAt(3n))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
    });

    it('refuses when one of several versions differs, or the content is no anchor', async () => {
      store('checkpoint', anchorAt(3n));
      store('checkpoint', anchorAt(3n, { chainHash: hashOf(9) }));
      await expect(sink.checkpoint(anchorAt(3n))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
      bucket.add(anchorKey('checkpoint', anchorAt(4n)), '{}');
      await expect(sink.checkpoint(anchorAt(4n))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
    });

    it('tells an object that is refused from a credential that is', async () => {
      const key = anchorKey('checkpoint', anchorAt(3n));
      store('checkpoint', anchorAt(3n));
      bucket.refuses.set(key, refusal('InvalidObjectState', 403));
      await expect(sink.checkpoint(anchorAt(3n))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
      bucket.refuses.set(key, refusal('AccessDenied', 403));
      await expect(sink.checkpoint(anchorAt(3n))).rejects.toMatchObject({
        name: 'AnchorStoreUnavailableError',
        reason: 'AccessDenied',
      });
    });

    it('takes a second heartbeat of the date as stored, also when the head moved meanwhile', async () => {
      await sink.heartbeat(anchorAt(3n));
      await sink.heartbeat(anchorAt(3n));
      await sink.heartbeat(anchorAt(8n));
      expect(bucket.versions).toHaveLength(1);
      await expect(sink.heartbeat(anchorAt(3n, { chainHash: hashOf(9) }))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
    });

    it('refuses when the heartbeat of the date names an epoch that is not open', async () => {
      store('heartbeat', anchorAt(3n, { epoch: 2 }));
      await expect(sink.heartbeat(anchorAt(4n))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
    });

    it('reads back only its own key, however many others begin with it', async () => {
      await sink.heartbeat(anchorAt(3n));
      const key = anchorKey('heartbeat', anchorAt(3n));
      for (let index = 0; index < 100; index += 1) bucket.add(`${key}x${index}`, 'junk');

      await sink.heartbeat(anchorAt(3n));

      expect(bucket.gets).toEqual([key]);
      expect(mock.commandCalls(ListObjectVersionsCommand)).toHaveLength(1);
    });

    it.each([
      ['AccessDenied', 403],
      ['ConditionalRequestConflict', 409],
    ])('says that the store is not available on %s, by name only', async (name, status) => {
      mock.on(PutObjectCommand).rejects(refusal(name, status));
      await expect(sink.checkpoint(anchorAt(3n))).rejects.toMatchObject({
        name: 'AnchorStoreUnavailableError',
        reason: name,
      });
    });
  });

  describe('the genesis of an epoch', () => {
    const key = `audit-anchors/${code}/genesis/2`;

    it('is written once under its own key, and again only with the same text', async () => {
      await sink.genesis(marketId, 2, '{"epoch":2}');
      await sink.genesis(marketId, 2, '{"epoch":2}');
      expect(bucket.versions.map((version) => [version.key, version.body])).toEqual([
        [key, '{"epoch":2}'],
      ]);
      await expect(sink.genesis(marketId, 2, '{"epoch":"2"}')).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
    });

    it('is read back with every version of it, by epoch', async () => {
      await sink.genesis(marketId, 2, 'second');
      await sink.genesis(marketId, 3, 'third');
      bucket.add(genesisKey(marketId, 3), 'planted');
      // Far past the size of one: never fetched.
      bucket.add(genesisKey(marketId, 4), 'x'.repeat(5_000));
      const { byEpoch, stray } = await source.geneses(marketId).catch(() => {
        throw new Error('unreadable');
      });
      expect(stray).toBe(true); // Pages of two: more than one page is not an operator's.
      expect(byEpoch.get(2)).toEqual({ texts: ['second'], damaged: false });

      const all = await sourceWith({ pageSize: 50 }).geneses(marketId);
      expect(all.stray).toBe(false);
      expect([...all.byEpoch.get(3)!.texts].sort()).toEqual(['planted', 'third']);
      expect(all.byEpoch.get(4)).toEqual({ texts: [], damaged: true });
      expect(bucket.gets).not.toContain(genesisKey(marketId, 4));
    });

    it('is a stray under any other name, and unreadable when the store does not answer', async () => {
      bucket.add(`${key}/x`, 'planted');
      await expect(source.geneses(marketId)).resolves.toMatchObject({ stray: true });
      mock.on(ListObjectVersionsCommand).rejects(refusal('AccessDenied', 403));
      await expect(source.geneses(marketId)).rejects.toMatchObject({ reason: 'AccessDenied' });
    });
  });

  it('writes a line of the operator log only under a key nobody took', async () => {
    const logKey = operatorLogKey(NOW, '01990000-0000-7000-8000-000000000001');
    await sink.line(logKey, 'one');
    await expect(sink.line(logKey, 'one')).rejects.toMatchObject({ name: 'AnchorConflictError' });
    expect(bucket.versions).toHaveLength(1);
  });

  describe('reads', () => {
    it('every version of every anchor of the epoch, over all pages', async () => {
      for (const seq of [1n, 5n, 9n]) store('checkpoint', anchorAt(seq));
      store('checkpoint', anchorAt(5n, { chainHash: hashOf(99) }));
      store('checkpoint', anchorAt(2n, { epoch: 2 }));
      store('heartbeat', anchorAt(9n));
      store('heartbeat', anchorAt(7n, { at: NOW.subtract({ hours: 24 * 300 }) }));

      const { anchors } = await undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all'));

      expect(anchors).toEqual([
        { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
        { chainSeq: 5n, versions: [hashOf(5), hashOf(99)], damaged: false },
        { chainSeq: 7n, versions: [hashOf(7)], damaged: false },
        // The checkpoint and the heartbeat of today name the same position.
        { chainSeq: 9n, versions: [hashOf(9), hashOf(9)], damaged: false },
      ]);
    });

    it('nothing of another Market', async () => {
      const other = testMarketId(code === 'AU' ? 'ZZ' : 'AU');
      store('checkpoint', anchorAt(1n, { marketId: other }));
      store('heartbeat', anchorAt(1n, { marketId: other }));
      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [],
        missing: null,
      });
    });

    it('for the hourly check: the heartbeats of the last days and the checkpoints since the oldest', async () => {
      const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });
      for (const seq of [10n, 20n, 25n, 30n, 40n]) store('checkpoint', anchorAt(seq));
      store('heartbeat', anchorAt(15n, { at: daysAgo(3) }));
      store('heartbeat', anchorAt(25n, { at: daysAgo(2) }));
      store('heartbeat', anchorAt(35n, { at: daysAgo(1) }));
      store('heartbeat', anchorAt(40n));

      const { anchors } = await source.anchors(marketId, { number: 1, newest: 1 }, 'recent');

      expect(anchors.map((a) => a.chainSeq)).toEqual([25n, 30n, 35n, 40n]);
      expect(bucket.gets.some((key) => /0(10|20)$|10-05$/.test(key))).toBe(false);
    });

    it('for the hourly check: every checkpoint when no recent heartbeat of the epoch exists', async () => {
      store('checkpoint', anchorAt(1n));
      store('heartbeat', anchorAt(1n, { at: NOW.subtract({ hours: 24 * 9 }) }));
      const { anchors } = await source.anchors(marketId, { number: 1, newest: 1 }, 'recent');
      expect(anchors.map((a) => a.chainSeq)).toEqual([1n]);
    });

    it('marks what is not the sealer’s: junk, a stray key, a deleted anchor; never reads a large object', async () => {
      store('checkpoint', anchorAt(1n));
      store('checkpoint', anchorAt(2n));
      bucket.add(anchorKey('checkpoint', anchorAt(2n)), 'junk');
      store('checkpoint', anchorAt(3n));
      bucket.markers.push(anchorKey('checkpoint', anchorAt(3n)));
      const large = `audit-anchors/${code}/1/note`;
      bucket.add(large, 'x'.repeat(2000));
      // Positions begin at 1: a key that names 0 is a stray one, not a position.
      bucket.add(`audit-anchors/${code}/1/${'0'.repeat(19)}`, 'junk');

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [
          { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
          { chainSeq: 2n, versions: [hashOf(2)], damaged: true },
          { chainSeq: 3n, versions: [hashOf(3)], damaged: true },
          { chainSeq: null, versions: [], damaged: true },
        ],
        missing: null,
      });
      expect(bucket.gets).not.toContain(large);
    });

    it('dates each position by the oldest object that names it, never by its key', async () => {
      const later = (minutes: number) => NOW.add({ minutes });
      const put = (
        sent: ChainAnchor,
        written: Temporal.Instant,
        kind: 'checkpoint' | 'heartbeat',
      ) => bucket.add(anchorKey(kind, sent), encodeAnchor(kind, sent), written);
      put(anchorAt(3n), later(3), 'checkpoint');
      put(anchorAt(3n, { chainHash: hashOf(9) }), later(1), 'checkpoint');
      // One key, two positions: the second was put over the first later.
      put(anchorAt(5n), NOW, 'heartbeat');
      put(anchorAt(4n), later(2), 'heartbeat');

      const { anchors } = await source.anchors(marketId, { number: 1, newest: 1 }, 'all');

      expect(anchors.map(({ chainSeq, writtenAt }) => [chainSeq, String(writtenAt)])).toEqual([
        [3n, String(later(1))],
        [4n, String(later(2))],
        [5n, String(NOW)],
      ]);
    });

    it('marks heartbeats that name an epoch nobody opened, or were not written on their date', async () => {
      store('checkpoint', anchorAt(4n));
      store('heartbeat', anchorAt(4n, { epoch: 2 }));
      // Written today for tomorrow, to take the place of the real one.
      const tomorrow = anchorAt(4n, { at: NOW.add({ hours: 24 }) });
      bucket.add(anchorKey('heartbeat', tomorrow), encodeAnchor('heartbeat', tomorrow), NOW);

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'recent')),
      ).resolves.toEqual({
        anchors: [
          { chainSeq: 4n, versions: [hashOf(4)], damaged: false },
          { chainSeq: null, versions: [], damaged: true },
        ],
        missing: null,
      });
    });

    it('is not stopped by an object the store will not give: it is damaged, the others are read', async () => {
      for (const seq of [1n, 2n, 3n]) store('checkpoint', anchorAt(seq));
      const archived = anchorKey('checkpoint', anchorAt(2n));
      bucket.refuses.set(archived, refusal('InvalidObjectState', 403));

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [
          { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
          { chainSeq: 2n, versions: [], damaged: true },
          { chainSeq: 3n, versions: [hashOf(3)], damaged: false },
        ],
        missing: null,
      });
    });

    it('answers what it read and names what is missing when the store fails on the way', async () => {
      for (const seq of [1n, 2n, 3n]) store('checkpoint', anchorAt(seq));
      bucket.refuses.set(anchorKey('checkpoint', anchorAt(2n)), refusal('SlowDown', 503));

      const reading = await source.anchors(marketId, { number: 1, newest: 1 }, 'all');
      expect(reading.missing).toBe('SlowDown');
      expect(reading.anchors.map((a) => a.chainSeq)).toEqual([1n, 3n]);
    });

    const dayAfter = (days: number) => anchorAt(1n, { at: NOW.add({ hours: 24 * days }) });

    it('compares the checkpoints beside a hundred planted heartbeats the store will not give', async () => {
      store('checkpoint', anchorAt(1n));
      for (let index = 0; index < 100; index += 1) {
        // Written on its own date, so only the refusal gives it away.
        const planted = dayAfter(index + 1);
        store('heartbeat', planted);
        bucket.refuses.set(anchorKey('heartbeat', planted), refusal('AccessDenied', 403));
        bucket.add(`audit-anchors/${code}/heartbeat/z${index}`, 'junk');
      }

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [
          { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
          { chainSeq: null, versions: [], damaged: true },
        ],
        missing: null,
      });
      expect(bucket.gets.some((key) => key.includes('/z'))).toBe(false);
    });

    it('calls no anchor damaged when the credential may not read, also beside an oversized object', async () => {
      for (const seq of [1n, 2n]) {
        store('checkpoint', anchorAt(seq));
        bucket.refuses.set(anchorKey('checkpoint', anchorAt(seq)), refusal('AccessDenied', 403));
      }
      bucket.add(anchorKey('checkpoint', anchorAt(3n)), 'x'.repeat(2000));

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [{ chainSeq: 3n, versions: [], damaged: true }],
        missing: 'AccessDenied',
      });
    });

    it('calls no anchor damaged when the right to read is taken away on the way', async () => {
      store('checkpoint', anchorAt(1n));
      store('heartbeat', anchorAt(2n));
      const heartbeat = anchorKey('heartbeat', anchorAt(2n));
      bucket.refuses.set(anchorKey('checkpoint', anchorAt(1n)), refusal('AccessDenied', 403));
      const gives = bucket.gets.push.bind(bucket.gets);
      bucket.gets.push = (key: string) => {
        if (bucket.gets.includes(heartbeat)) {
          bucket.refuses.set(heartbeat, refusal('AccessDenied', 403));
        }
        return gives(key);
      };

      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [{ chainSeq: 2n, versions: [hashOf(2)], damaged: false }],
        missing: 'AccessDenied',
      });
    });

    it.each([
      ['a store that is down', 'ServiceUnavailable', 503],
      ['a wrong credential', 'InvalidAccessKeyId', 403],
    ])('stops asking %s', async (_name, reason, status) => {
      for (let seq = 1n; seq <= 200n; seq += 1n) {
        store('checkpoint', anchorAt(seq, { chainHash: hashOf(1) }));
        bucket.refuses.set(anchorKey('checkpoint', anchorAt(seq)), refusal(reason, status));
      }
      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [],
        missing: reason,
      });
      expect(bucket.gets.length).toBeLessThan(100);
    });

    it('reads the others when the content of one never ends', async () => {
      for (const seq of [1n, 2n]) store('checkpoint', anchorAt(seq));
      store('heartbeat', anchorAt(2n));
      bucket.stalls.add(anchorKey('heartbeat', anchorAt(2n)));

      const reading = await sourceWith({ requestMs: 20 }).anchors(
        marketId,
        { number: 1, newest: 1 },
        'all',
      );

      expect(reading.missing).toBe('TimeoutError');
      expect(reading.anchors.map((a) => a.chainSeq)).toEqual([1n, 2n]);
    });

    it('reads the newest first', async () => {
      for (let seq = 1n; seq <= 60n; seq += 1n) {
        store('checkpoint', anchorAt(seq, { chainHash: hashOf(1) }));
      }
      await source.anchors(marketId, { number: 1, newest: 1 }, 'all');
      expect(bucket.gets[0]).toBe(anchorKey('checkpoint', anchorAt(60n)));
      expect(bucket.gets).toHaveLength(60);
    });

    describe('beside a flood of planted objects', () => {
      it('reads the recent heartbeats by their exact keys and says that it stopped at the cap', async () => {
        store('heartbeat', anchorAt(5n));
        for (let seq = 5n; seq <= 40n; seq += 1n) {
          bucket.add(anchorKey('checkpoint', anchorAt(seq)), 'junk');
        }
        for (let index = 0; index < 50; index += 1) {
          bucket.add(`audit-anchors/${code}/heartbeat/2026-10-07x${index}`, 'junk');
        }

        const reading = await sourceWith({ recentVersions: 6 }).anchors(
          marketId,
          { number: 1, newest: 1 },
          'recent',
        );

        expect(reading.missing).toBe('TooManyRecentAnchors');
        expect(reading.anchors[0]).toMatchObject({
          chainSeq: 5n,
          versions: [hashOf(5)],
          damaged: true,
        });
        expect(bucket.gets).toHaveLength(7);
      });

      it('goes on where the last full reading stopped, and is complete at the end of the round', async () => {
        store('heartbeat', anchorAt(12n));
        for (let seq = 1n; seq <= 12n; seq += 1n) store('checkpoint', anchorAt(seq));
        const slow = sourceWith({ readMs: 50 });
        const seen = new Set<bigint | null>();
        // The heartbeat, the checkpoint beside it and two pages more; then the time ends.
        bucket.readsUntilStall = 6;
        const first = await slow.anchors(marketId, { number: 1, newest: 1 }, 'all');
        expect(first.missing).toBe('ReadingContinues');
        for (const anchor of first.anchors) seen.add(anchor.chainSeq);
        expect(seen).toEqual(new Set([1n, 2n, 3n, 4n, 12n]));

        bucket.readsUntilStall = Infinity;
        bucket.gets.length = 0;
        const second = await slow.anchors(marketId, { number: 1, newest: 1 }, 'all');

        expect(second.missing).toBeNull();
        for (const anchor of second.anchors) seen.add(anchor.chainSeq);
        expect(seen.size).toBe(12);
        expect(bucket.gets).not.toContain(anchorKey('checkpoint', anchorAt(1n)));

        // The next round starts at the first anchor again.
        const third = await slow.anchors(marketId, { number: 1, newest: 1 }, 'all');
        expect(third.anchors).toHaveLength(12);
      });

      it('refuses a second full reading at once: neither calls complete what the other read', async () => {
        store('heartbeat', anchorAt(12n));
        for (let seq = 1n; seq <= 12n; seq += 1n) store('checkpoint', anchorAt(seq));
        const slow = sourceWith({});

        const both = await Promise.all([
          slow.anchors(marketId, { number: 1, newest: 1 }, 'all'),
          slow.anchors(marketId, { number: 1, newest: 1 }, 'all'),
        ]);

        expect(both.map(({ missing }) => missing).sort()).toEqual(['Busy', null]);
        expect(both.find(({ missing }) => missing === null)!.anchors).toHaveLength(12);
        await expect(
          slow.anchors(marketId, { number: 1, newest: 1 }, 'all'),
        ).resolves.toMatchObject({ missing: null });
      });

      it('does not call a round complete when an earlier part of it had a gap', async () => {
        for (let seq = 1n; seq <= 12n; seq += 1n) store('checkpoint', anchorAt(seq));
        const failing = anchorKey('checkpoint', anchorAt(2n));
        bucket.refuses.set(failing, refusal('SlowDown', 503));
        const slow = sourceWith({ readMs: 50, recentVersions: 2 });
        bucket.readsUntilStall = 6;
        await slow.anchors(marketId, { number: 1, newest: 1 }, 'all');

        bucket.readsUntilStall = Infinity;
        bucket.refuses.clear();
        await expect(
          slow.anchors(marketId, { number: 1, newest: 1 }, 'all'),
        ).resolves.toMatchObject({
          missing: 'SlowDown',
        });
        await expect(
          slow.anchors(marketId, { number: 1, newest: 1 }, 'all'),
        ).resolves.toMatchObject({ missing: null });
      });
    });

    it('names a listing that was cut short', async () => {
      mock.on(ListObjectVersionsCommand).resolves({ IsTruncated: true });
      await expect(
        undated(source.anchors(marketId, { number: 1, newest: 1 }, 'all')),
      ).resolves.toEqual({
        anchors: [],
        missing: 'IncompleteListing',
      });
    });
  });
});
