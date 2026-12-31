import { Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import { LogAnchorSink, type AnchorSink, type AnchorSource } from './anchor-sink';
import { anchorS3Client, S3AnchorSink, S3AnchorSource } from './s3-anchor-store';

/**
 * Where this process anchors the audit chain (docs/design/domain/platform-audit.md 8): the bucket
 * outside the server when `AUDIT_ANCHOR_*` is set, which only the worker accepts; else log lines,
 * which cannot be read back, so the verifier then has no source.
 */
export class AuditAnchors implements OnModuleDestroy {
  readonly sink: AnchorSink;
  readonly source: AnchorSource | null;
  private readonly clients: readonly ReturnType<typeof anchorS3Client>[];

  constructor({ auditAnchor }: Pick<AppConfig, 'auditAnchor'>, clock: Clock) {
    if (auditAnchor === null) {
      this.sink = new LogAnchorSink();
      this.source = null;
      this.clients = [];
    } else {
      const { bucket, region, write, read } = auditAnchor;
      const writer = anchorS3Client({ region, credentials: write });
      const reader = anchorS3Client({ region, credentials: read });
      const source = new S3AnchorSource(reader, bucket, clock);
      this.sink = new S3AnchorSink(writer, bucket, source);
      this.source = source;
      this.clients = [writer, reader];
      new Logger('AuditAnchor').log({ msg: 'audit.anchor.store' });
    }
  }

  onModuleDestroy(): void {
    for (const client of this.clients) client.destroy();
  }
}
