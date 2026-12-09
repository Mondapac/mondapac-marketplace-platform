import type { CallContext } from '@mondapac/shared-kernel';
import type { ChangeSetAccess } from '../application/ports/change-set.repository';
import type { ChangeSetDraftProbe } from '../application/use-cases/change-set-draft-probe.use-case';
import type { ChangeSetPriceProbe } from '../application/use-cases/change-set-price-probe.use-case';
import type { ChangeSetStockProbe } from '../application/use-cases/change-set-stock-probe.use-case';
import type { ChangeSetRight } from '../domain/change-set';

type Probe = Pick<ChangeSetPriceProbe | ChangeSetStockProbe | ChangeSetDraftProbe, 'execute'>;

/**
 * {@link ChangeSetAccess} through the use-case gate: one probe per right, asked on every call, so
 * a role change or a removed team member takes effect at once. A probe that throws counts as "no"
 * (fail closed).
 */
export class GateChangeSetAccess implements ChangeSetAccess {
  constructor(private readonly probes: Readonly<Record<ChangeSetRight, Probe>>) {}

  async rights(context: CallContext): Promise<ReadonlySet<ChangeSetRight>> {
    const entries = Object.entries(this.probes) as [ChangeSetRight, Probe][];
    const answers = await Promise.all(
      entries.map(async ([right, probe]) => {
        try {
          return (await probe.execute(context, {})).ok ? right : null;
        } catch {
          return null;
        }
      }),
    );
    return new Set(answers.filter((right): right is ChangeSetRight => right !== null));
  }
}
