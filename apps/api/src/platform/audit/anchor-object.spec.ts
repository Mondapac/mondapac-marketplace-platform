import { Temporal } from '@mondapac/shared-kernel';
import { TEST_MARKETS, testMarketId } from '../../../test/support/test-config';
import { anchorKey, decodeAnchor, encodeAnchor, MAX_ANCHOR_BYTES } from './anchor-object';
import type { ChainAnchor } from './anchor-sink';
import { chainHashText } from './audit-hash';

// The names and content of the anchor objects (docs/design/domain/platform-audit.md 8).

describe.each(TEST_MARKETS)('anchor objects of market %s', (code) => {
  const marketId = testMarketId(code);
  const anchor: ChainAnchor = {
    marketId,
    epoch: 1,
    chainSeq: 9_007_199_254_740_993n,
    chainHash: chainHashText(new Uint8Array(32).fill(0xab)),
    hashVersion: 1,
    // 09:30 the next day in Brisbane: the date of a heartbeat is the UTC one in every Market.
    at: Temporal.Instant.from('2026-10-08T23:30:00.123Z'),
  };

  it('names a checkpoint by position, so the names sort in chain order', () => {
    const key = (chainSeq: bigint) => anchorKey('checkpoint', { ...anchor, chainSeq });
    expect(key(42n)).toBe(`audit-anchors/${code}/1/0000000000000000042`);
    expect(key(9n) < key(10n)).toBe(true);
    expect(key(9_223_372_036_854_775_807n)).toHaveLength(key(1n).length);
  });

  it('names a heartbeat by its UTC date', () => {
    expect(anchorKey('heartbeat', anchor)).toBe(`audit-anchors/${code}/heartbeat/2026-10-08`);
  });

  it.each(['checkpoint', 'heartbeat'] as const)('reads back the %s it writes', (kind) => {
    const text = encodeAnchor(kind, anchor);
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_ANCHOR_BYTES / 2);
    expect(decodeAnchor(marketId, anchorKey(kind, anchor), text)).toEqual({
      epoch: 1,
      chainSeq: 9_007_199_254_740_993n,
      chainHash: anchor.chainHash,
      hashVersion: 1,
    });
  });

  describe('refuses', () => {
    const key = anchorKey('checkpoint', anchor);
    const good = JSON.parse(encodeAnchor('checkpoint', anchor)) as Record<string, unknown>;

    it.each([
      ['no JSON', 'x'],
      ['null', 'null'],
      ['a list', '[]'],
      ['another format', JSON.stringify({ ...good, format: 2 })],
      ['another kind', JSON.stringify({ ...good, kind: 'note' })],
      ['another Market', JSON.stringify({ ...good, marketId: 'QQ' })],
      ['another epoch than its key', JSON.stringify({ ...good, epoch: 2 })],
      ['another position than its key', JSON.stringify({ ...good, chainSeq: '7' })],
      ['a position as a number', JSON.stringify({ ...good, chainSeq: 7 })],
      ['a position past bigint', JSON.stringify({ ...good, chainSeq: '9999999999999999999' })],
      ['a hash of another form', JSON.stringify({ ...good, chainHash: 'ab' })],
      ['no hash version', JSON.stringify({ ...good, hashVersion: undefined })],
      ['a time that is none', JSON.stringify({ ...good, at: 'today' })],
    ])('%s', (_name, text) => {
      expect(decodeAnchor(marketId, key, text)).toBeNull();
    });

    it('a heartbeat copied to another date', () => {
      const text = encodeAnchor('heartbeat', anchor);
      expect(decodeAnchor(marketId, `audit-anchors/${code}/heartbeat/2026-10-09`, text)).toBeNull();
    });
  });
});
