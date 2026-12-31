import type { AuditWriter, CallContext } from '../../../platform';
import type { Stamps } from '../alpha/application/ports';

/** Bound for gamma only: it writes gamma's row, never the row of another module. */
export class GammaStamps implements Stamps {
  constructor(
    private readonly audit: AuditWriter,
    private readonly context: CallContext,
  ) {}

  stamp(): Promise<void> {
    return this.audit.record(this.context, null as never);
  }
}
