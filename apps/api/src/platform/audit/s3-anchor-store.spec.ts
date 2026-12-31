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
import { anchorKey, encodeAnchor, type AnchorKind } from './anchor-object';
import type { ChainAnchor } from './anchor-sink';
import { chainHashText } from './audit-hash';
import { S3AnchorSink, S3AnchorSource } from './s3-anchor-store';

// The S3 anchor store on an in-memory versioned bucket: which requests it sends and what it makes
// of the answers. That a real server answers so is test/anchor/s3-anchor-store.anchor-spec.ts.

const BUCKET = 'audit-anchors-test';
const NOW = Temporal.Instant.from('2026-10-08T06:00:00Z');
const hashOf = (byte: number) => chainHashText(new Uint8Array(32).fill(byte));
const refusal = (name: string, status: number) =>
  new S3ServiceException({ name, $fault: 'client', $metadata: { httpStatusCode: status } });

/** A versioned bucket: the conditional put, version listings in pages of two, reads by version. */
class Bucket {
  readonly versions: { key: string; id: string; body: string }[] = [];
  readonly markers: string[] = [];
  readonly gets: string[] = [];

  add(key: string, body: string): void {
    this.versions.push({ key, id: `v${this.versions.length + 1}`, body });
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
      .callsFake((input: { Prefix: string; KeyMarker?: string; VersionIdMarker?: string }) => {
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
        const page = all.slice(0, 2);
        const last = page.at(-1);
        return {
          Versions: page.map((v) => ({ Key: v.key, VersionId: v.id, Size: v.body.length })),
          DeleteMarkers: this.markers
            .filter((key) => page.some((v) => v.key === key))
            .map((Key) => ({ Key, VersionId: 'm' })),
          IsTruncated: all.length > page.length,
          ...(all.length > page.length
            ? { NextKeyMarker: last?.key, NextVersionIdMarker: last?.id }
            : {}),
        };
      });
    mock.on(GetObjectCommand).callsFake((input: { Key: string; VersionId: string }) => {
      this.gets.push(input.Key);
      const found = this.versions.find((v) => v.key === input.Key && v.id === input.VersionId);
      return { Body: { transformToString: () => Promise.resolve(found!.body) } };
    });
  }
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
  const store = (kind: AnchorKind, anchor: ChainAnchor) =>
    bucket.add(anchorKey(kind, anchor), encodeAnchor(kind, anchor));

  beforeEach(() => {
    mock.reset();
    bucket = new Bucket();
    bucket.serve(mock);
    const client = new S3Client({ region: 'ap-southeast-2' });
    source = new S3AnchorSource(client, BUCKET, new FixedClock(NOW));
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

    it('takes a second heartbeat of the date as stored, also when the head moved meanwhile', async () => {
      await sink.heartbeat(anchorAt(3n));
      await sink.heartbeat(anchorAt(3n));
      await sink.heartbeat(anchorAt(8n));
      expect(bucket.versions).toHaveLength(1);
      await expect(sink.heartbeat(anchorAt(3n, { chainHash: hashOf(9) }))).rejects.toMatchObject({
        name: 'AnchorConflictError',
      });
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

  describe('reads', () => {
    it('every version of every anchor of the epoch, over all pages', async () => {
      for (const seq of [1n, 5n, 9n]) store('checkpoint', anchorAt(seq));
      store('checkpoint', anchorAt(5n, { chainHash: hashOf(99) }));
      store('checkpoint', anchorAt(2n, { epoch: 2 }));
      store('heartbeat', anchorAt(9n));
      store('heartbeat', anchorAt(7n, { at: NOW.subtract({ hours: 24 * 300 }) }));
      store('heartbeat', anchorAt(6n, { epoch: 2, at: NOW.subtract({ hours: 24 }) }));

      const anchors = await source.anchors(marketId, 1, 'all');

      expect(anchors).toEqual([
        { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
        { chainSeq: 5n, versions: [hashOf(5), hashOf(99)], damaged: false },
        // The checkpoint and the heartbeat of today name the same position.
        { chainSeq: 9n, versions: [hashOf(9), hashOf(9)], damaged: false },
        { chainSeq: 7n, versions: [hashOf(7)], damaged: false },
      ]);
    });

    it('nothing of another Market', async () => {
      const other = testMarketId(code === 'AU' ? 'ZZ' : 'AU');
      store('checkpoint', anchorAt(1n, { marketId: other }));
      store('heartbeat', anchorAt(1n, { marketId: other }));
      await expect(source.anchors(marketId, 1, 'all')).resolves.toEqual([]);
    });

    it('for the hourly check: the heartbeats of the last days and the checkpoints since the oldest', async () => {
      const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });
      for (const seq of [10n, 20n, 25n, 30n, 40n]) store('checkpoint', anchorAt(seq));
      store('heartbeat', anchorAt(15n, { at: daysAgo(3) }));
      store('heartbeat', anchorAt(25n, { at: daysAgo(2) }));
      store('heartbeat', anchorAt(35n, { at: daysAgo(1) }));
      store('heartbeat', anchorAt(40n));

      const anchors = await source.anchors(marketId, 1, 'recent');

      expect(anchors.map((a) => a.chainSeq)).toEqual([25n, 30n, 40n, 35n]);
      expect(bucket.gets.some((key) => /0(10|20)$|10-05$/.test(key))).toBe(false);
    });

    it('for the hourly check: every checkpoint when no recent heartbeat of the epoch exists', async () => {
      store('checkpoint', anchorAt(1n));
      store('heartbeat', anchorAt(1n, { at: NOW.subtract({ hours: 24 * 9 }) }));
      const anchors = await source.anchors(marketId, 1, 'recent');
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

      await expect(source.anchors(marketId, 1, 'all')).resolves.toEqual([
        { chainSeq: 1n, versions: [hashOf(1)], damaged: false },
        { chainSeq: 2n, versions: [hashOf(2)], damaged: true },
        { chainSeq: 3n, versions: [hashOf(3)], damaged: true },
        { chainSeq: null, versions: [], damaged: true },
      ]);
      expect(bucket.gets).not.toContain(large);
    });

    it('rejects when a page or an object cannot be read, never answering with a part', async () => {
      store('checkpoint', anchorAt(1n));
      mock.on(GetObjectCommand).rejects(refusal('SlowDown', 503));
      await expect(source.anchors(marketId, 1, 'all')).rejects.toMatchObject({
        reason: 'SlowDown',
      });
      mock.on(ListObjectVersionsCommand).resolves({ IsTruncated: true });
      await expect(source.anchors(marketId, 1, 'all')).rejects.toMatchObject({
        reason: 'IncompleteListing',
      });
    });
  });
});
