import { randomBytes } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectVersionsCommand,
  PutObjectCommand,
  PutObjectLockConfigurationCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { anchorKey, encodeAnchor, genesisKey } from '../../src/platform/audit/anchor-object';
import type { ChainAnchor } from '../../src/platform/audit/anchor-sink';
import { chainHashText } from '../../src/platform/audit/audit-hash';
import { S3AnchorSink, S3AnchorSource } from '../../src/platform/audit/s3-anchor-store';
import { TEST_MARKETS, testMarketId } from '../support/test-config';

// The outside copy of the audit chain on a real S3 server with Object Lock (the `anchor-store`
// service of docker-compose.yml, its credentials in config/anchor-store-local/s3.json). The bucket
// is made as the runbook of the real one will make it: a default retention in compliance mode, one
// credential that may only put and one that may only list and get versions. The stand-in's own
// limits: docs/reviews/adr-0029-spike-1-storage.md.

const ENDPOINT = `http://127.0.0.1:${process.env.ANCHOR_STORE_PORT ?? '8333'}`;
const BUCKET = `audit-anchors-${randomBytes(6).toString('hex')}`;
// The server's own clock dates the heartbeats, so the test uses the same day.
const NOW = Temporal.Now.instant().round('millisecond');

const clientOf = (name: string) =>
  new S3Client({
    endpoint: ENDPOINT,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: name, secretAccessKey: `${name}-local` },
  });
const owner = clientOf('anchor-owner');
const writer = clientOf('anchor-writer');
const reader = clientOf('anchor-reader');
/** The bucket of the paging test: many anchors. */
const LARGE_BUCKET = `${BUCKET}-large`;
const sourceOf = (bucket: string) => new S3AnchorSource(reader, bucket, new FixedClock(NOW));
const source = sourceOf(BUCKET);
const sink = new S3AnchorSink(writer, BUCKET, source);
const hashOf = (byte: number) => chainHashText(new Uint8Array(32).fill(byte));

beforeAll(async () => {
  for (const Bucket of [BUCKET, LARGE_BUCKET]) {
    await owner.send(new CreateBucketCommand({ Bucket, ObjectLockEnabledForBucket: true }));
    await owner.send(
      new PutObjectLockConfigurationCommand({
        Bucket,
        ObjectLockConfiguration: {
          ObjectLockEnabled: 'Enabled',
          Rule: { DefaultRetention: { Mode: 'COMPLIANCE', Days: 1 } },
        },
      }),
    );
  }
});
afterAll(() => [owner, writer, reader].forEach((client) => client.destroy()));

describe.each(TEST_MARKETS)('S3 anchor store on a real server, market %s', (code) => {
  const marketId = testMarketId(code);
  const anchorAt = (chainSeq: bigint, over: Partial<ChainAnchor> = {}): ChainAnchor => ({
    marketId,
    epoch: 1,
    chainSeq,
    chainHash: hashOf(Number(chainSeq)),
    hashVersion: 1,
    at: NOW,
    ...over,
  });
  const versionsOf = async (key: string) => {
    const page = await owner.send(new ListObjectVersionsCommand({ Bucket: BUCKET, Prefix: key }));
    return (page.Versions ?? []).map((version) => version.VersionId!);
  };

  it('writes an anchor once, under the bucket’s own compliance retention', async () => {
    const key = anchorKey('checkpoint', anchorAt(1n));
    await sink.checkpoint(anchorAt(1n));
    // The same again is stored; something else is refused; neither leaves a second version.
    await sink.checkpoint(anchorAt(1n));
    await expect(sink.checkpoint(anchorAt(1n, { chainHash: hashOf(9) }))).rejects.toMatchObject({
      name: 'AnchorConflictError',
    });
    const versions = await versionsOf(key);
    expect(versions).toHaveLength(1);

    const head = await owner.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }));
    expect(head.ObjectLockMode).toBe('COMPLIANCE');
    expect(head.ObjectLockRetainUntilDate!.getTime()).toBeGreaterThan(Date.now() + 23 * 3600_000);

    for (const client of [writer, reader, owner]) {
      await expect(
        client.send(
          new DeleteObjectCommand({
            Bucket: BUCKET,
            Key: key,
            VersionId: versions[0]!,
            ...(client === owner ? { BypassGovernanceRetention: true } : {}),
          }),
        ),
      ).rejects.toMatchObject({ $metadata: { httpStatusCode: 403 } });
    }
    await expect(versionsOf(key)).resolves.toEqual(versions);
  });

  it('keeps one heartbeat per date', async () => {
    await sink.heartbeat(anchorAt(1n));
    await sink.heartbeat(anchorAt(6n));
    await expect(versionsOf(anchorKey('heartbeat', anchorAt(6n)))).resolves.toHaveLength(1);
  });

  it('keeps the start of an epoch once, and shows what else lies there', async () => {
    const text = JSON.stringify({ epoch: 2, marketId });
    await sink.genesis(marketId, 2, text);
    await sink.genesis(marketId, 2, text);
    await expect(sink.genesis(marketId, 2, `${text} `)).rejects.toMatchObject({
      name: 'AnchorConflictError',
    });
    await expect(versionsOf(genesisKey(marketId, 2))).resolves.toHaveLength(1);
    const { byEpoch, stray } = await source.geneses(marketId);
    expect([...byEpoch]).toEqual([[2, { texts: [text], damaged: false }]]);
    expect(stray).toBe(false);
  });

  it('writes a line of the operator log once, and never over another', async () => {
    const key = `audit-anchors/operator-log/2026-12-31/${code}`;
    await sink.line(key, 'one');
    await expect(sink.line(key, 'two')).rejects.toMatchObject({ name: 'AnchorConflictError' });
    await expect(versionsOf(key)).resolves.toHaveLength(1);
  });

  it('gives each credential its own rights only', async () => {
    const key = anchorKey('checkpoint', anchorAt(1n));
    const [version] = await versionsOf(key);
    const denied = { $metadata: { httpStatusCode: 403 } };
    await expect(
      writer.send(new GetObjectCommand({ Bucket: BUCKET, Key: key, VersionId: version })),
    ).rejects.toMatchObject(denied);
    await expect(
      writer.send(new ListObjectVersionsCommand({ Bucket: BUCKET })),
    ).rejects.toMatchObject(denied);
    await expect(
      writer.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key })),
    ).rejects.toMatchObject(denied);
    await expect(
      reader.send(new PutObjectCommand({ Bucket: BUCKET, Key: `${key}0`, Body: 'x' })),
    ).rejects.toMatchObject(denied);
  });

  it('reads back every version, also behind an overwrite and a delete marker', async () => {
    await sink.checkpoint(anchorAt(2n));
    await sink.checkpoint(anchorAt(3n));
    // A stolen write credential puts without the condition; the owner hides an anchor.
    const forged = anchorAt(2n, { chainHash: hashOf(8) });
    await writer.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: anchorKey('checkpoint', forged),
        Body: encodeAnchor('checkpoint', forged),
      }),
    );
    await owner.send(
      new DeleteObjectCommand({ Bucket: BUCKET, Key: anchorKey('checkpoint', anchorAt(3n)) }),
    );

    const reading = await source.anchors(marketId, { number: 1, newest: 1 }, 'all');
    expect(reading.missing).toBeNull();
    const anchors = new Map(reading.anchors.map((anchor) => [anchor.chainSeq, anchor]));

    expect([...anchors.keys()]).toEqual([1n, 2n, 3n]);
    expect([...anchors.get(2n)!.versions].sort()).toEqual([hashOf(2), hashOf(8)]);
    expect(anchors.get(2n)!.damaged).toBe(false);
    expect(anchors.get(3n)).toMatchObject({ chainSeq: 3n, versions: [hashOf(3)], damaged: true });
  });

  it('starts the hourly read at the oldest recent heartbeat, over more than one page', async () => {
    const large = new S3AnchorSink(writer, LARGE_BUCKET, sourceOf(LARGE_BUCKET));
    const at = (seq: bigint) => anchorAt(seq, { chainHash: hashOf(1) });
    await large.heartbeat(at(500n));
    const seqs = Array.from({ length: 1100 }, (_, index) => BigInt(index + 499));
    for (let index = 0; index < seqs.length; index += 50) {
      await Promise.all(seqs.slice(index, index + 50).map((seq) => large.checkpoint(at(seq))));
    }

    const { anchors, missing } = await sourceOf(LARGE_BUCKET).anchors(
      marketId,
      { number: 1, newest: 1 },
      'recent',
    );

    expect(missing).toBeNull();
    expect(anchors.map((anchor) => anchor.chainSeq)).toEqual(seqs.slice(1));
  });
});
