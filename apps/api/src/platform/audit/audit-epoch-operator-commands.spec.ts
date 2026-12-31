import type { INestApplicationContext } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { PLATFORM_TENANT_ID } from '../market-context/tenant';
import { AUDIT_EPOCH_OPERATOR_COMMANDS } from './audit-epoch-operator-commands';
import { chainHashText } from './audit-hash';
import { AuditRecovery } from './audit-recovery';

// What an operator types and reads (docs/security/runbooks/audit-recovery.md); the recovery itself is in
// audit-recovery.spec.ts.

const context = testCallContext(testMarketContext('AU', PLATFORM_TENANT_ID), 'system');
const HASH = Buffer.alloc(32, 0xab);
const opened = {
  epoch: 3,
  genesis: { epoch: 1, chainSeq: 7n, chainHash: HASH, hashVersion: 1 },
  closedHead: 9n,
  disputedFrom: 8n as bigint | null,
  lost: [{ epoch: 1, heldTo: 9n, knownTo: 12n }],
  findingTotals: { 'audit.anchor.mismatch': 2 },
  notCopied: null as string | null,
};

function run(name: string, values: Record<string, string>, recovery: Partial<AuditRecovery>) {
  const app = {
    get: (token: unknown) => (token === AuditRecovery ? recovery : undefined),
  } as unknown as INestApplicationContext;
  return AUDIT_EPOCH_OPERATOR_COMMANDS.find((command) => command.name === name)!.run(
    app,
    context,
    values,
  );
}

describe('audit-chain-new-epoch', () => {
  const open = jest.fn();
  const command = (values: Record<string, string>) =>
    run('audit-chain-new-epoch', values, { open });
  beforeEach(() => open.mockReset());

  it('passes the reason and the head of the backup on, and prints what is lost', async () => {
    open.mockResolvedValue(ok(opened));
    await expect(
      command({ reason: 'restore', 'backup-head': `1:9:${HASH.toString('hex')}` }),
    ).resolves.toEqual({
      done: true,
      body: {
        outcome: 'opened',
        epoch: 3,
        continuesFrom: { epoch: 1, chainSeq: '7', chainHash: chainHashText(HASH) },
        closedHead: '9',
        disputedFrom: '8',
        lost: [{ epoch: 1, from: '10', to: '12' }],
        findings: { 'audit.anchor.mismatch': 2 },
      },
    });
    expect(open).toHaveBeenCalledWith(context, {
      reason: 'restore',
      backupHead: { epoch: 1, chainSeq: 9n, chainHash: HASH },
    });
  });

  it('is not done while the outside copy does not hold the epoch', async () => {
    open.mockResolvedValue(ok({ ...opened, notCopied: 'AnchorStoreUnavailableError' }));
    await expect(command({ reason: 'broken-link' })).resolves.toMatchObject({
      done: false,
      body: { outcome: 'opened-not-copied', epoch: 3, reason: 'AnchorStoreUnavailableError' },
    });
  });

  it('answers the refusal, and refuses what it cannot read before anything runs', async () => {
    open.mockResolvedValue(err('nothing-found'));
    await expect(command({ reason: 'broken-link' })).resolves.toEqual({
      done: false,
      body: { outcome: 'nothing-found' },
    });
    open.mockClear();
    await expect(command({ reason: 'because' })).resolves.toMatchObject({
      body: { outcome: 'unknown-reason' },
    });
    for (const head of [
      '1:9',
      '1:9:abcd',
      `0:9:${HASH.toString('hex')}`,
      `sha256:${'a'.repeat(64)}`,
    ]) {
      await expect(command({ reason: 'restore', 'backup-head': head })).resolves.toMatchObject({
        body: { outcome: 'backup-head-unreadable' },
      });
    }
    expect(open).not.toHaveBeenCalled();
  });
});

describe('audit-chain-copy-epoch', () => {
  const copyEpoch = jest.fn();
  const command = (values: Record<string, string>) =>
    run('audit-chain-copy-epoch', values, { copyEpoch });
  beforeEach(() => copyEpoch.mockReset());

  it('copies the epoch of that command, or says why not', async () => {
    copyEpoch.mockResolvedValueOnce(ok({ notCopied: null }));
    await expect(command({ epoch: '3', correlation: 'the-command' })).resolves.toEqual({
      done: true,
      body: { outcome: 'copied', epoch: 3 },
    });
    expect(copyEpoch).toHaveBeenCalledWith(context, 3, 'the-command');
    copyEpoch.mockResolvedValueOnce(ok({ notCopied: 'AnchorConflictError' }));
    await expect(command({ epoch: '3', correlation: 'the-command' })).resolves.toEqual({
      done: false,
      body: { outcome: 'not-copied', reason: 'AnchorConflictError' },
    });
    copyEpoch.mockResolvedValueOnce(err('no-such-epoch'));
    await expect(command({ epoch: '3', correlation: 'other' })).resolves.toMatchObject({
      done: false,
      body: { outcome: 'no-such-epoch' },
    });
  });

  it.each(['0', '3x', '99999999'])('refuses the epoch %s before it looks', async (epoch) => {
    await expect(command({ epoch, correlation: 'the-command' })).resolves.toMatchObject({
      done: false,
      body: { outcome: 'no-such-epoch' },
    });
    expect(copyEpoch).not.toHaveBeenCalled();
  });
});
