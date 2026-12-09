import type { CallContext } from '@mondapac/shared-kernel';
import type { UseSellerChangeSetRow } from '../application/use-cases/use-seller-change-set-row.use-case';
import type {
  ChangeSetTarget,
  ChangeSource,
  SellerChangeSetSourcesFacade,
} from '../contracts/change-set-sources.facade';

/** Passes the caller's `CallContext` unchanged to the use case; any refusal is `manual`. */
export class SellerChangeSetSourcesFacadeImplementation implements SellerChangeSetSourcesFacade {
  constructor(private readonly useRow: UseSellerChangeSetRow) {}

  async sourceOf(
    context: CallContext,
    input: {
      readonly changeSetId: unknown;
      readonly target: ChangeSetTarget;
      readonly saved: bigint;
    },
  ): Promise<ChangeSource> {
    try {
      const result = await this.useRow.execute(context, input);
      return result.ok ? result.value : 'manual';
    } catch {
      return 'manual';
    }
  }
}
