import type { OperatorCommand } from '../operator/operator-command';
import { EPOCH_REASONS, type EpochReason } from './audit-chain-epochs';
import { chainHashText } from './audit-hash';
import { AuditRecovery, type KnownHead } from './audit-recovery';

/**
 * The operator commands of the audit chain (docs/security/runbooks/audit-recovery.md). The body holds
 * codes, positions and hashes only.
 */
export const AUDIT_EPOCH_OPERATOR_COMMANDS: readonly OperatorCommand[] = Object.freeze([
  {
    name: 'audit-chain-new-epoch',
    flags: ['reason'],
    optionalFlags: ['backup-head'],
    async run(app, context, { reason, 'backup-head': head }) {
      if (!isReason(reason)) return refused('unknown-reason');
      const backupHead = head === undefined ? null : parseHead(head);
      if (backupHead === undefined) return refused('backup-head-unreadable');
      const result = await app.get(AuditRecovery).open(context, { reason, backupHead });
      if (!result.ok) return refused(result.error);
      const { epoch, genesis, closedHead, disputedFrom, lost, findingTotals, notCopied } =
        result.value;
      return {
        done: notCopied === null,
        body: {
          outcome: notCopied === null ? 'opened' : 'opened-not-copied',
          epoch,
          continuesFrom: {
            epoch: genesis.epoch,
            chainSeq: genesis.chainSeq.toString(),
            chainHash: chainHashText(genesis.chainHash),
          },
          closedHead: closedHead.toString(),
          disputedFrom: disputedFrom?.toString() ?? null,
          lost: lost.map(({ epoch: of, heldTo, knownTo }) => ({
            epoch: of,
            from: (heldTo + 1n).toString(),
            to: knownTo.toString(),
          })),
          findings: findingTotals,
          ...(notCopied === null ? {} : { reason: notCopied }),
        },
      };
    },
  },
  {
    name: 'audit-chain-copy-epoch',
    flags: ['epoch', 'correlation'],
    async run(app, context, { epoch, correlation }) {
      if (!/^[1-9]\d{0,6}$/.test(epoch!)) {
        return refused('no-such-epoch');
      }
      const result = await app.get(AuditRecovery).copyEpoch(context, Number(epoch), correlation!);
      if (!result.ok) return refused(result.error);
      const { notCopied } = result.value;
      return notCopied === null
        ? { done: true, body: { outcome: 'copied', epoch: Number(epoch) } }
        : refused('not-copied', notCopied);
    },
  },
]);

export const AUDIT_EPOCH_OPERATOR_USAGE = [
  `       operator audit-chain-new-epoch --market <id> --reason <${EPOCH_REASONS.join('|')}>`,
  '                [--backup-head <epoch>:<chain_seq>:<chain hash of the manifest>]',
  '       operator audit-chain-copy-epoch --market <id> --epoch <n> --correlation <id>',
].join('\n');

function refused(outcome: string, reason?: string) {
  return { done: false, body: { outcome, ...(reason === undefined ? {} : { reason }) } };
}

function isReason(value: string | undefined): value is EpochReason {
  return (EPOCH_REASONS as readonly (string | undefined)[]).includes(value);
}

/** `<epoch>:<chain_seq>:<64 hex digits>`, as the manifest of a backup has them. */
function parseHead(text: string): KnownHead | undefined {
  const match = /^([1-9]\d{0,6}):(0|[1-9]\d{0,17}):([0-9a-f]{64})$/.exec(text);
  if (match === null) return undefined;
  return {
    epoch: Number(match[1]),
    chainSeq: BigInt(match[2]!),
    chainHash: Buffer.from(match[3]!, 'hex'),
  };
}
