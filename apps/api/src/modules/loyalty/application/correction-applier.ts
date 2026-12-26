import type { CallContext } from '@mondapac/shared-kernel';
import type {
  ApplyOutcome,
  RevertRequest,
  SystemChangeApplier,
} from '../../../platform/change-review/change-review';
import { applyFiledCorrection, checkFiledCorrection } from './correction-flow';
import type { MembersDependencies } from './members-dependencies';

/**
 * `loyalty.points-correction` (System requests): points by hand over a limit of the Market. The
 * approving admin needs the key of a correction (registered with the applier), and may not approve one
 * of their own account.
 */
export class CorrectionApplier implements SystemChangeApplier {
  constructor(private readonly deps: MembersDependencies) {}

  async check(context: CallContext, request: RevertRequest): Promise<'ok' | 'not-permitted'> {
    try {
      const may = await checkFiledCorrection(this.deps, context, request);
      return may ? 'ok' : 'not-permitted';
    } catch {
      return 'not-permitted';
    }
  }

  apply(context: CallContext, request: RevertRequest): Promise<ApplyOutcome> {
    return applyFiledCorrection(this.deps, context, request);
  }
}
