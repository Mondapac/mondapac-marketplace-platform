import { Logger } from '@nestjs/common';
import { parseCorrelationId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, MarketContext } from '@mondapac/shared-kernel';
import { createCallContext, systemActor } from '@mondapac/shared-kernel/contexts';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  FakeUnitOfWork,
  InMemoryAuditChainStore,
  RecordingAnchor,
  RecordingSealerFindings,
} from '../../../test/support/in-memory-audit-chain';
import { TEST_MARKETS } from '../../../test/support/test-config';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import type { AnchorSource } from './anchor-sink';
import type { OpenedEpoch } from './audit-chain-epochs';
import type { SealRecord } from './audit-chain-store';
import { chainHashOf, chainHashText, hashAuditRow, type AuditRowRecord } from './audit-hash';
import { AuditRecovery, type EpochRequest } from './audit-recovery';
import { AuditSealer } from './audit-sealer';
import { AuditVerifier } from './audit-verifier';

// Recovery of the audit chain (docs/design/domain/platform-audit.md 9.1) with the real sealer and the
// real verifier on in-memory tables, for both Market fixtures: after each kind of break the operator
// opens an epoch, the sealer goes on in it, and a full check says so. The database rights and the
// CHECKs are in test/db/platform-audit-chain.db-spec.ts.

const START = Temporal.Instant.from('2026-10-08T06:00:00Z');

let sequence = 0;
function rowAt(market: MarketContext, at: Temporal.Instant): AuditRowRecord {
  sequence += 1;
  return {
    id: `01990000-0000-7000-8000-${String(sequence).padStart(12, '0')}`,
    marketId: market.marketId,
    tenantId: market.tenantId,
    occurredAt: at,
    actorType: 'SYSTEM',
    actorId: null,
    actingAsId: null,
    action: 'identity.role.seeded',
    targetType: 'identity.role',
    targetId: '01990000-0000-7000-8000-0000000000cc',
    before: null,
    after: { n: 1 },
    correlationId: `job-${sequence}`,
  };
}

describe.each(TEST_MARKETS)('AuditRecovery (PA 9.1) for market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', PLATFORM_TENANT_ID);
  const context = testCallContext(market, 'system');

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  /** Two runs of the sealer an hour apart: anchors at positions 3 and 6 of `code`'s chain. */
  async function setUp({ anchored = true } = {}) {
    const clock = new FixedClock(START);
    const store = new InMemoryAuditChainStore();
    const units = new FakeUnitOfWork();
    const anchor = new RecordingAnchor();
    const newSealer = () =>
      new AuditSealer(units, store, anchor, clock, new RecordingSealerFindings());
    let sealer = newSealer();
    const seal = async (rows: number, of: MarketContext = market) => {
      for (let index = 0; index < rows; index += 1) {
        store.addRow(rowAt(of, clock.now().subtract({ minutes: 5, seconds: 30 - index })));
      }
      await sealer.run(testCallContext(of, 'system'));
      clock.advance(Temporal.Duration.from({ minutes: 65 }));
    };
    await seal(3);
    await seal(3);
    await seal(2, other);
    const verifier = new AuditVerifier(units, store, clock, anchor);
    const written: AuditEntry[] = [];
    const events: string[] = [];
    const recovery = new AuditRecovery(
      units,
      store,
      verifier,
      anchor,
      anchored ? anchor : null,
      { record: (_context, entry) => (written.push(entry), Promise.resolve()) },
      {
        record: (_context, finding) => {
          events.push(`${finding.code} ${finding.severity} ${finding.count}`);
          return Promise.resolve('event');
        },
      },
      clock,
    );
    const open = (reason: EpochRequest['reason'], backupHead: EpochRequest['backupHead'] = null) =>
      recovery.open(context, { reason, backupHead });
    const sealAt = (epoch: number, chainSeq: bigint): SealRecord =>
      store.seals.find(
        (seal) =>
          seal.epoch === epoch &&
          seal.chainSeq === chainSeq &&
          store.rows.some((row) => row.id === seal.auditLogId && row.marketId === code),
      )!;
    return {
      ...{ clock, store, anchor, verifier, recovery, written, events, open, seal, sealAt },
      restartWorker: () => (sealer = newSealer()),
    };
  }

  /** The database as it was `keep` seals into epoch 1: a backup put back. */
  function restoreTo(store: InMemoryAuditChainStore, keep: bigint) {
    const gone = store.seals.filter(
      (seal) =>
        (seal.chainSeq > keep || seal.epoch > 1) &&
        store.rows.some((row) => row.id === seal.auditLogId && row.marketId === code),
    );
    const ids = new Set(gone.map((seal) => seal.auditLogId));
    store.seals = store.seals.filter((seal) => !gone.includes(seal));
    store.rows.splice(0, store.rows.length, ...store.rows.filter((row) => !ids.has(row.id)));
    store.checkpoints = store.checkpoints.filter(
      (point) =>
        (point as unknown as { marketId: string }).marketId !== code ||
        (point.epoch === 1 && point.chainSeq <= keep),
    );
    store.epochs = store.epochs.filter(({ marketId }) => marketId !== code);
  }

  const codesOf = async (verifier: AuditVerifier, of: CallContext = context) =>
    (await verifier.verify(of, 'full')).findings.map(({ code: found }) => found);

  it('goes on from the last anchored seal below a broken link, and a full check is then clean', async () => {
    const s = await setUp();
    s.store.replaceSeal(1, 5n, { chainHash: Buffer.alloc(32, 7) }, code);
    const third = s.sealAt(1, 3n);

    const result = await s.open('broken-link');

    expect(result).toMatchObject({
      ok: true,
      value: {
        epoch: 2,
        genesis: { epoch: 1, chainSeq: 3n, chainHash: third.chainHash, hashVersion: 1 },
        lost: [],
        notCopied: null,
      },
    });
    expect(s.store.epochs).toMatchObject([
      {
        marketId: code,
        epoch: 2,
        reason: 'broken-link',
        start: { auditLogId: third.auditLogId },
        correlationId: context.correlationId,
      },
    ]);
    expect(s.events).toEqual(['epoch-opened s2 1']);
    expect(s.written).toMatchObject([
      {
        action: 'platform.audit.epoch-opened',
        targetId: 'market',
        after: { epoch: 2, reason: 'broken-link', genesisEpoch: 1, genesisPosition: 3 },
      },
    ]);

    // The rows of the rejected seals are sealed again, once, and new rows after them.
    await s.seal(2);
    expect(await codesOf(s.verifier)).toEqual([]);
    const report = await s.verifier.verify(context, 'full');
    expect(report).toMatchObject({ epoch: 2, pinnedHead: 5n, complete: true });
    expect(report.closedEpochs).toMatchObject([
      {
        ...{ epoch: 1, reason: 'broken-link', upTo: 3n, rejected: 3 },
        ...{ closedHead: 6n, disputedFrom: null },
      },
    ]);
    // The other Market's chain was not touched.
    expect(await codesOf(s.verifier, testCallContext(other, 'system'))).toEqual([]);
  });

  it('after a restore reports the lost positions and never uses the lost epoch numbers again', async () => {
    const s = await setUp();
    s.store.replaceSeal(1, 5n, { chainHash: Buffer.alloc(32, 7) }, code);
    await s.open('broken-link');
    await s.seal(2);
    expect(s.sealAt(2, 5n)).toBeDefined();
    restoreTo(s.store, 3n);
    s.restartWorker();

    await expect(s.open('broken-link')).resolves.toEqual({ ok: false, error: 'outside-is-ahead' });
    const result = await s.open('restore', {
      epoch: 1,
      chainSeq: 3n,
      chainHash: s.sealAt(1, 3n).chainHash,
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        epoch: 3,
        genesis: { epoch: 1, chainSeq: 3n },
        lost: [
          { epoch: 1, heldTo: 3n, knownTo: 6n },
          { epoch: 2, heldTo: 0n, knownTo: 5n },
        ],
      },
    });
    await s.seal(2);
    expect(await codesOf(s.verifier)).toEqual([]);
  });

  it('opens an epoch after a clean restore only for that reason', async () => {
    const s = await setUp();
    await expect(s.open('broken-link')).resolves.toEqual({ ok: false, error: 'nothing-found' });
    await expect(s.open('rows-lost')).resolves.toEqual({ ok: false, error: 'nothing-found' });
    expect(s.store.epochs).toEqual([]);
    await expect(s.open('restore')).resolves.toMatchObject({
      ok: true,
      value: { epoch: 2, genesis: { chainSeq: 6n }, lost: [] },
    });
    await s.seal(1);
    expect(await codesOf(s.verifier)).toEqual([]);
  });

  it('names a tail that was cut off as lost rows', async () => {
    const s = await setUp();
    restoreTo(s.store, 4n);
    s.restartWorker();
    await expect(s.open('broken-link')).resolves.toEqual({ ok: false, error: 'outside-is-ahead' });
    await expect(s.open('rows-lost')).resolves.toMatchObject({
      ok: true,
      value: { genesis: { chainSeq: 3n }, lost: [{ epoch: 1, heldTo: 4n, knownTo: 6n }] },
    });
  });

  it('compares the head in the manifest of the backup with the chain', async () => {
    const s = await setUp();
    const known = { epoch: 1, chainSeq: 6n, chainHash: s.sealAt(1, 6n).chainHash };
    await expect(s.open('restore', { ...known, chainHash: Buffer.alloc(32, 9) })).resolves.toEqual({
      ok: false,
      error: 'backup-mismatch',
    });
    expect(s.store.epochs).toEqual([]);
    // More rows in the backup than here: also lost, when no anchor says so.
    await expect(s.open('restore', { ...known, chainSeq: 9n })).resolves.toMatchObject({
      ok: true,
      value: { lost: [{ epoch: 1, heldTo: 6n, knownTo: 9n }] },
    });
  });

  it('refuses without an outside copy, with one it cannot read, and with one that vouches for nothing', async () => {
    const none = await setUp({ anchored: false });
    await expect(none.open('restore')).resolves.toEqual({ ok: false, error: 'no-outside-copy' });

    const down = await setUp();
    down.anchor.missing = 'TimeoutError';
    await expect(down.open('restore')).resolves.toEqual({ ok: false, error: 'check-incomplete' });
    down.anchor.missing = null;
    down.anchor.genesesDown = true;
    await expect(down.open('restore')).resolves.toEqual({ ok: false, error: 'check-incomplete' });

    const empty = await setUp();
    empty.anchor.checkpoints.length = 0;
    empty.anchor.heartbeats.length = 0;
    await expect(empty.open('restore')).resolves.toEqual({ ok: false, error: 'no-anchored-seal' });

    for (const { store, written, events } of [none, down, empty]) {
      expect(store.epochs).toEqual([]);
      expect(written).toEqual([]);
      expect(events).toEqual([]);
    }
  });

  it.each([
    ['between two anchors', 5n, 'edited'],
    ['at an anchor and a checkpoint', 6n, 'edited'],
    ['deleted', 6n, 'deleted'],
    ['moved to another time', 2n, 'moved'],
    ['edited, and one with an old date added beside it', 5n, 'edited-and-backdated'],
    ['edited, and one of tomorrow added beside it', 5n, 'edited-and-future'],
  ])('refuses when only a row was changed: %s', async (_case, chainSeq, change) => {
    const s = await setUp();
    const { store } = s;
    const at = store.rows.findIndex(({ id }) => id === s.sealAt(1, chainSeq).auditLogId);
    const row = store.rows[at]!;
    if (change === 'deleted') store.rows.splice(at, 1);
    else if (change.startsWith('edited')) store.rows[at] = { ...row, after: { n: 2 } };
    else store.rows[at] = { ...row, occurredAt: row.occurredAt.subtract({ seconds: 7 }) };
    if (change === 'edited-and-backdated') store.addRow(rowAt(market, row.occurredAt));
    if (change === 'edited-and-future')
      store.addRow(rowAt(market, s.clock.now().add({ hours: 24 })));
    const before = await codesOf(s.verifier);
    expect(before).not.toEqual([]);
    if (change === 'moved') expect(before).toContain('audit.row.unsealed');
    if (change === 'edited-and-backdated') expect(before).toContain('audit.row.unsealed');
    if (change === 'edited-and-future') expect(before).toContain('audit.row.future');
    if (change === 'edited' && chainSeq === 6n) {
      expect(before).toEqual(
        expect.arrayContaining(['audit.row.mismatch', 'audit.anchor.mismatch']),
      );
      expect(before).toContain('audit.checkpoint.mismatch');
    }
    await expect(s.open('broken-link')).resolves.toEqual({ ok: false, error: 'only-rows-changed' });
    expect(store.epochs).toEqual([]);

    // Beside a broken link it is no reason to refuse, nor when we say that we did it.
    if (change === 'edited') {
      const { store: other, ...rest } = await setUp();
      const index = other.rows.findIndex(({ id }) => id === rest.sealAt(1, chainSeq).auditLogId);
      other.rows[index] = { ...other.rows[index]!, after: { n: 2 } };
      other.replaceSeal(1, 4n, { chainHash: Buffer.alloc(32, 7) }, code);
      await expect(rest.open('broken-link')).resolves.toMatchObject({ ok: true });
    }
    await expect(s.open('operator-error')).resolves.toMatchObject({ ok: true });
  });

  it('opens one when the seal and not the row was changed: at the head the worker stops', async () => {
    const s = await setUp();
    s.store.replaceSeal(1, 6n, { rowHash: Buffer.alloc(32, 7) }, code);
    expect(await codesOf(s.verifier)).toEqual(['audit.row.mismatch']);
    await expect(s.open('broken-link')).resolves.toMatchObject({ ok: true });
  });

  it('opens one when the outside copy disagrees with the seal of a changed row', async () => {
    const s = await setUp();
    await rewriteFrom4(s);
    const at = s.store.rows.findIndex(({ id }) => id === s.sealAt(1, 6n).auditLogId);
    s.store.rows[at] = { ...s.store.rows[at]!, after: { n: 3 } };
    await expect(s.open('broken-link')).resolves.toMatchObject({
      ok: true,
      value: { disputedFrom: 6n },
    });
  });

  /** What a database owner does: edits row 4 and makes every seal after it new. */
  async function rewriteFrom4(s: Awaited<ReturnType<typeof setUp>>) {
    const { store } = s;
    const at = store.rows.findIndex(({ id }) => id === s.sealAt(1, 4n).auditLogId);
    store.rows[at] = { ...store.rows[at]!, after: { n: 2 } };
    let prev = s.sealAt(1, 3n).chainHash;
    for (const chainSeq of [4n, 5n, 6n]) {
      const seal = s.sealAt(1, chainSeq);
      const rowHash = hashAuditRow(store.rows.find(({ id }) => id === seal.auditLogId)!).hash;
      const { epoch, hashVersion, late } = seal;
      const chainHash = chainHashOf({ epoch, hashVersion, late, chainSeq, prev, rowHash });
      store.replaceSeal(1, chainSeq, { rowHash, chainHash }, code);
      prev = chainHash;
    }
    store.checkpoints = store.checkpoints.filter(({ chainSeq }) => chainSeq !== 6n);
    await Promise.resolve();
  }

  it.each([
    ['below the anchor that disagrees', 5n],
    ['above it', 7n],
  ])('is not fooled by an anchor planted for a rewritten chain, %s', async (_case, planted) => {
    const s = await setUp();
    if (planted === 7n) {
      await s.seal(1);
      // Not anchored by the sealer in this test, so the position is free.
      const sent = s.anchor.checkpoints.findIndex((sent) => sent.chainSeq === 7n);
      if (sent >= 0) s.anchor.checkpoints.splice(sent, 1);
      s.anchor.heartbeats.splice(
        0,
        s.anchor.heartbeats.length,
        ...s.anchor.heartbeats.filter((sent) => sent.chainSeq !== 7n),
      );
      s.store.checkpoints = s.store.checkpoints.filter(({ chainSeq }) => chainSeq !== 7n);
    }
    await rewriteFrom4(s);
    if (planted === 7n) {
      const seal = s.sealAt(1, 7n);
      const { epoch, hashVersion, late, rowHash } = seal;
      const prev = s.sealAt(1, 6n).chainHash;
      const chainHash = chainHashOf({ epoch, hashVersion, late, chainSeq: 7n, prev, rowHash });
      s.store.replaceSeal(1, 7n, { chainHash }, code);
    }
    const head = planted === 7n ? 7n : 6n;
    await s.anchor.checkpoint({
      ...{ marketId: market.marketId, epoch: 1, chainSeq: planted, hashVersion: 1 },
      ...{ chainHash: chainHashText(s.sealAt(1, planted).chainHash), at: s.clock.now() },
    });
    expect(await codesOf(s.verifier)).toEqual(['audit.anchor.mismatch']);

    await expect(s.open('broken-link')).resolves.toMatchObject({
      ok: true,
      value: { genesis: { chainSeq: 3n }, closedHead: head, disputedFrom: 6n },
    });
    // The new epoch is clean, and what was in dispute stays written down in three places.
    await s.seal(1);
    const report = await s.verifier.verify(context, 'full');
    expect(report.findings).toEqual([]);
    expect(report.closedEpochs).toMatchObject([{ upTo: 3n, closedHead: head, disputedFrom: 6n }]);
    expect(s.written).toMatchObject([{ after: { closedHead: Number(head), disputedFrom: 6 } }]);
    expect(s.anchor.genesisTexts.get(`${code}/2`)![0]).toContain('"disputedFrom":"6"');
  });

  it('seals a row again whose late seal does not count, first in the new epoch', async () => {
    const s = await setUp();
    // A row that came late lies below the genesis seal, its seal above it.
    s.store.addRow(rowAt(market, START.subtract({ minutes: 20 })));
    await s.seal(0);
    const late = s.store.seals.find((seal) => seal.late)!;
    expect(late.chainSeq).toBe(7n);
    s.store.replaceSeal(1, 5n, { chainHash: Buffer.alloc(32, 7) }, code);
    s.restartWorker();
    await expect(s.open('broken-link')).resolves.toMatchObject({
      ok: true,
      value: { genesis: { chainSeq: 3n } },
    });
    await s.seal(1);
    expect(s.store.seals.filter((seal) => seal.auditLogId === late.auditLogId)).toHaveLength(2);
    expect(await codesOf(s.verifier)).toEqual([]);
  });

  it('stays complete in a new bucket that holds the genesis but no anchor of the closed epoch', async () => {
    const s = await setUp();
    await s.open('restore');
    await s.seal(1);
    for (const sent of [s.anchor.checkpoints, s.anchor.heartbeats]) {
      sent.splice(0, sent.length, ...sent.filter(({ epoch }) => epoch === 2));
    }
    await expect(s.verifier.verify(context, 'full')).resolves.toMatchObject({
      ...{ complete: true, findings: [], outsideCopy: 'read' },
    });
  });

  it('names the most that the outside copy or the backup knew', async () => {
    const s = await setUp();
    restoreTo(s.store, 4n);
    s.restartWorker();
    await expect(
      s.open('restore', { epoch: 1, chainSeq: 9n, chainHash: Buffer.alloc(32, 1) }),
    ).resolves.toMatchObject({
      ok: true,
      value: { lost: [{ epoch: 1, heldTo: 4n, knownTo: 9n }] },
    });
  });

  it('goes on with a reading of the outside copy that takes several checks', async () => {
    const s = await setUp();
    s.anchor.missing = 'ReadingContinues';
    const verify = jest.spyOn(s.verifier, 'verify').mockImplementation(async (...given) => {
      if (verify.mock.calls.length === 3) s.anchor.missing = null;
      return AuditVerifier.prototype.verify.apply(s.verifier, given);
    });
    await expect(s.open('restore')).resolves.toMatchObject({ ok: true });
    expect(verify).toHaveBeenCalledTimes(3);
  });

  it('never continues from an anchored seal above a break, nor from an anchor that disagrees', async () => {
    const s = await setUp();
    // The chain is rewritten from position 2: the anchor at 3 no longer agrees.
    s.store.replaceSeal(1, 2n, { chainHash: Buffer.alloc(32, 7) }, code);
    await expect(s.open('broken-link')).resolves.toEqual({ ok: false, error: 'no-anchored-seal' });
  });

  it('reports an epoch that could not be copied, and copies it for its own correlation id only', async () => {
    const s = await setUp();
    jest.spyOn(s.anchor, 'genesis').mockRejectedValueOnce(new TypeError('gone'));
    await expect(s.open('restore')).resolves.toMatchObject({
      ok: true,
      value: { epoch: 2, notCopied: 'TypeError' },
    });
    expect(await codesOf(s.verifier)).toEqual(['audit.epoch.mismatch']);
    // Until then no other epoch is built on it.
    await expect(s.open('restore')).resolves.toEqual({ ok: false, error: 'epoch-not-copied' });

    await expect(s.recovery.copyEpoch(context, 2, 'another-command')).resolves.toEqual({
      ok: false,
      error: 'no-such-epoch',
    });
    await expect(s.recovery.copyEpoch(context, 3, context.correlationId)).resolves.toEqual({
      ok: false,
      error: 'no-such-epoch',
    });
    await expect(s.recovery.copyEpoch(context, 2, context.correlationId)).resolves.toEqual({
      ok: true,
      value: { notCopied: null },
    });
    expect(await codesOf(s.verifier)).toEqual([]);
  });

  it('never builds on an epoch row that somebody forged', async () => {
    const s = await setUp();
    const sixth = s.sealAt(1, 6n);
    const forged: OpenedEpoch = {
      epoch: 2,
      reason: 'restore',
      genesis: { epoch: 1, chainSeq: 6n, chainHash: sixth.chainHash, hashVersion: 1 },
      start: { occurredAt: sixth.auditOccurredAt, auditLogId: sixth.auditLogId },
      closedHead: 6n,
      disputedFrom: null,
      openedAt: s.clock.now(),
      correlationId: 'forged-by-somebody',
    };
    s.store.epochs.push({ ...forged, marketId: code });
    expect(await codesOf(s.verifier)).toEqual(['audit.epoch.mismatch']);
    await expect(s.open('foreign-seal')).resolves.toEqual({ ok: false, error: 'epoch-not-copied' });
  });

  it('continues from the genesis of an epoch in which nothing was anchored yet', async () => {
    const s = await setUp();
    await s.open('restore');
    const second = parseCorrelationId('second-command');
    if (!second.ok) throw new Error('unreachable');
    const again = createCallContext(market, systemActor(market), second.value);
    await expect(
      s.recovery.open(again, { reason: 'operator-error', backupHead: null }),
    ).resolves.toMatchObject({
      ok: true,
      value: { epoch: 3, genesis: { epoch: 2, chainSeq: 0n } },
    });
    await s.seal(2);
    expect(await codesOf(s.verifier)).toEqual([]);
    expect((await s.verifier.verify(context, 'full')).closedEpochs).toHaveLength(2);
  });

  it('jumps over the number of a foreign seal, and never takes a number with something in it', async () => {
    const s = await setUp();
    const { store } = s;
    const sixth = s.sealAt(1, 6n);
    store.seals.push({ ...sixth, epoch: 5, chainSeq: 1n });
    expect(await codesOf(s.verifier)).toEqual(['audit.seal.unknown-epoch']);
    await expect(s.open('foreign-seal')).resolves.toMatchObject({ ok: true, value: { epoch: 6 } });
    expect(await codesOf(s.verifier)).toEqual([]);

    // The worker's login may add checkpoints too, and its key objects outside: far away and next door.
    store.seals.push({ ...sixth, epoch: 999_999, chainSeq: 1n });
    const plant = (epoch: number, chainSeq: bigint) =>
      store.insertCheckpoint(market, {
        ...{ epoch, chainSeq, chainHash: Buffer.alloc(32, 7), hashVersion: 1 },
        createdAt: s.clock.now(),
      });
    await plant(1_000_000, 1n);
    await plant(7, 0n);
    s.anchor.genesisTexts.set(`${code}/999999`, ['planted']);
    expect((await codesOf(s.verifier)).sort()).toEqual([
      'audit.checkpoint.mismatch',
      'audit.checkpoint.mismatch',
      'audit.epoch.mismatch',
      'audit.seal.unknown-epoch',
    ]);
    await expect(s.open('foreign-seal')).resolves.toMatchObject({ ok: true, value: { epoch: 8 } });
  });

  it('is not stopped by a row of planted numbers, nor by a flood outside', async () => {
    const s = await setUp();
    for (let epoch = 1001; epoch <= 1150; epoch += 1) {
      await s.store.insertCheckpoint(market, {
        ...{ epoch, chainSeq: 1n, chainHash: Buffer.alloc(32, 7), hashVersion: 1 },
        createdAt: s.clock.now(),
      });
    }
    const read = s.anchor.anchors.bind(s.anchor);
    let missing = 'TooManyRecentAnchors';
    jest
      .spyOn(s.anchor, 'anchors')
      .mockImplementation((marketId, epoch, scope) =>
        epoch.number === 1151
          ? Promise.resolve({ anchors: [], missing })
          : read(marketId, epoch, scope),
      );
    s.anchor.genesisTexts.set(`${code}/1152`, ['planted']);
    await expect(s.open('foreign-seal')).resolves.toMatchObject({
      ok: true,
      value: { epoch: 1153 },
    });
    // A copy that does not answer is no proof that a number is taken.
    const again = await setUp();
    missing = 'TimeoutError';
    const readAgain = again.anchor.anchors.bind(again.anchor);
    jest
      .spyOn(again.anchor, 'anchors')
      .mockImplementation((marketId, epoch, scope) =>
        epoch.number === 2
          ? Promise.resolve({ anchors: [], missing })
          : readAgain(marketId, epoch, scope),
      );
    await expect(again.open('restore')).resolves.toEqual({ ok: false, error: 'check-incomplete' });
  });

  it('never calls position 0 disputed: the database refuses such an epoch', async () => {
    const s = await setUp();
    const read = s.anchor.anchors.bind(s.anchor);
    jest.spyOn(s.anchor, 'anchors').mockImplementation(async (marketId, epoch, scope) => {
      const reading = await read(marketId, epoch, scope);
      const planted = { chainSeq: 0n, versions: [], damaged: true };
      return epoch.number === 1 ? { ...reading, anchors: [planted, ...reading.anchors] } : reading;
    });
    await expect(s.open('broken-link')).resolves.toMatchObject({
      ok: true,
      value: { disputedFrom: null },
    });
  });

  it('changes nothing when another operator was faster', async () => {
    const s = await setUp();
    jest.spyOn(s.store, 'insertEpoch').mockResolvedValue(false);
    await expect(s.open('restore')).resolves.toEqual({ ok: false, error: 'chain-changed' });
    expect(s.written).toEqual([]);
    expect(s.anchor.genesisTexts.size).toBe(0);
  });

  it('prints the genesis the outside copy holds', async () => {
    const s = await setUp();
    await s.open('restore');
    const { byEpoch } = await (s.anchor as AnchorSource).geneses(market.marketId);
    expect(JSON.parse(byEpoch.get(2)!.texts[0]!)).toMatchObject({
      marketId: code,
      epoch: 2,
      reason: 'restore',
      genesisChainSeq: '6',
      genesisChainHash: chainHashText(s.sealAt(1, 6n).chainHash),
      correlationId: context.correlationId,
    });
  });
});
