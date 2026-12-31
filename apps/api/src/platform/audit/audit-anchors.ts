import { Logger, type OnModuleDestroy } from '@nestjs/common';
import type { Clock } from '@mondapac/shared-kernel';
import type { AppConfig } from '../config/app-config';
import type { OperatorLog, OperatorLogEntry } from '../operator/operator-command';
import { operatorLogKey } from './anchor-object';
import {
  AnchorStoreUnavailableError,
  LogAnchorSink,
  type AnchorSink,
  type AnchorSource,
} from './anchor-sink';
import { anchorS3Client, S3AnchorSink, S3AnchorSource } from './s3-anchor-store';

/**
 * Where this process anchors the audit chain (docs/design/domain/platform-audit.md 8): the bucket
 * outside the server when `AUDIT_ANCHOR_*` is set, which only the worker and the operator commands
 * accept; else log lines, which cannot be read back, so the verifier then has no source. The operator
 * log (9.2) lies in the same bucket.
 */
export class AuditAnchors implements OnModuleDestroy {
  readonly sink: AnchorSink;
  readonly source: AnchorSource | null;
  /**
   * The operator log. Without the bucket it goes to standard error, on a computer or where the
   * server was told so (`OPERATOR_LOG=stderr`); elsewhere it fails, and the command with it.
   */
  readonly operatorLog: OperatorLog;
  private readonly clients: readonly ReturnType<typeof anchorS3Client>[];

  constructor(
    { auditAnchor, operatorLogToStderr }: Pick<AppConfig, 'auditAnchor' | 'operatorLogToStderr'>,
    clock: Clock,
    writeError: (line: string) => Promise<void> = toStandardError,
  ) {
    if (auditAnchor === null) {
      this.sink = new LogAnchorSink();
      this.source = null;
      this.clients = [];
      this.operatorLog = (entry) =>
        operatorLogToStderr
          ? writeError(lineOf(entry, clock))
          : Promise.reject(new AnchorStoreUnavailableError('NotSetUp'));
    } else {
      const { bucket, region, write, read } = auditAnchor;
      const writer = anchorS3Client({ region, credentials: write });
      const reader = anchorS3Client({ region, credentials: read });
      const source = new S3AnchorSource(reader, bucket, clock);
      const sink = new S3AnchorSink(writer, bucket, source);
      this.sink = sink;
      this.operatorLog = (entry) =>
        sink.line(operatorLogKey(clock.now(), entry.correlationId), lineOf(entry, clock));
      this.source = source;
      this.clients = [writer, reader];
      new Logger('AuditAnchor').log({ msg: 'audit.anchor.store' });
    }
  }

  onModuleDestroy(): void {
    for (const client of this.clients) client.destroy();
  }
}

function lineOf(entry: OperatorLogEntry, clock: Clock): string {
  return JSON.stringify({ msg: 'operator-command', at: clock.now().toString(), ...entry });
}

function toStandardError(line: string): Promise<void> {
  return new Promise((resolve, reject) =>
    process.stderr.write(`${line}\n`, (error) => (error ? reject(error) : resolve())),
  );
}
