import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { LogAnchorSink } from './anchor-sink';
import { AuditAnchors } from './audit-anchors';
import { AnchorStoreUnavailableError } from './anchor-sink';
import { S3AnchorSink, S3AnchorSource } from './s3-anchor-store';

const clock = new FixedClock(Temporal.Instant.from('2026-10-08T06:00:00Z'));

describe('where the audit chain is anchored', () => {
  it('is the log while nothing is set up, and then nothing can be read back', () => {
    const anchors = new AuditAnchors({ auditAnchor: null, operatorLogToStderr: true }, clock);
    expect(anchors.sink).toBeInstanceOf(LogAnchorSink);
    expect(anchors.source).toBeNull();
  });

  it('is the bucket once it is set up, for writing and for reading back', () => {
    const key = (name: string) => ({ accessKeyId: name, secretAccessKey: `${name}-secret` });
    const auditAnchor = {
      bucket: 'mondapac-audit',
      region: 'ap-southeast-2',
      write: key('writer'),
      read: key('reader'),
    };
    const anchors = new AuditAnchors({ auditAnchor, operatorLogToStderr: false }, clock);
    expect(anchors.sink).toBeInstanceOf(S3AnchorSink);
    expect(anchors.source).toBeInstanceOf(S3AnchorSource);
    anchors.onModuleDestroy();
  });
});

describe('where the operator log goes (PA 9.2)', () => {
  const entry = {
    osUser: 'node',
    host: 'a1b2c3',
    operator: 'dana',
    command: 'first-admin',
    marketId: 'AU',
    correlationId: '01990000-0000-7000-8000-000000000001',
  };

  it('is standard error where that is allowed', async () => {
    const lines: string[] = [];
    const { operatorLog } = new AuditAnchors(
      { auditAnchor: null, operatorLogToStderr: true },
      clock,
      (line) => (lines.push(line), Promise.resolve()),
    );
    await operatorLog(entry);
    expect(lines.map((line) => JSON.parse(line) as unknown)).toEqual([
      { msg: 'operator-command', at: '2026-10-08T06:00:00Z', ...entry },
    ]);
  });

  it('is nowhere else without the bucket: the command is refused', async () => {
    const written = jest.fn(() => Promise.resolve());
    const { operatorLog } = new AuditAnchors(
      { auditAnchor: null, operatorLogToStderr: false },
      clock,
      written,
    );
    await expect(operatorLog(entry)).rejects.toBeInstanceOf(AnchorStoreUnavailableError);
    expect(written).not.toHaveBeenCalled();
  });

  it('is an object of its own in the bucket once that is set up', async () => {
    const line = jest.spyOn(S3AnchorSink.prototype, 'line').mockResolvedValue();
    const key = (name: string) => ({ accessKeyId: name, secretAccessKey: `${name}-secret` });
    const anchors = new AuditAnchors(
      {
        auditAnchor: {
          bucket: 'mondapac-audit',
          region: 'ap-southeast-2',
          write: key('writer'),
          read: key('reader'),
        },
        operatorLogToStderr: false,
      },
      clock,
    );
    await anchors.operatorLog(entry);
    expect(line).toHaveBeenCalledWith(
      `audit-anchors/operator-log/2026-10-08/060000000-${entry.correlationId}`,
      expect.stringContaining('"operator":"dana"'),
    );
    line.mockRestore();
    anchors.onModuleDestroy();
  });
});
