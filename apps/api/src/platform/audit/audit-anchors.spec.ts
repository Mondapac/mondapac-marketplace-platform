import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { LogAnchorSink } from './anchor-sink';
import { AuditAnchors } from './audit-anchors';
import { S3AnchorSink, S3AnchorSource } from './s3-anchor-store';

const clock = new FixedClock(Temporal.Instant.from('2026-10-08T06:00:00Z'));

describe('where the audit chain is anchored', () => {
  it('is the log while nothing is set up, and then nothing can be read back', () => {
    const anchors = new AuditAnchors({ auditAnchor: null }, clock);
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
    const anchors = new AuditAnchors({ auditAnchor }, clock);
    expect(anchors.sink).toBeInstanceOf(S3AnchorSink);
    expect(anchors.source).toBeInstanceOf(S3AnchorSource);
    anchors.onModuleDestroy();
  });
});
