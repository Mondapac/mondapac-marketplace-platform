import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import type {
  PopupSpanCounts,
  PopupStatsRegistry,
  PopupStatsSource,
} from '../application/ports/popup-stats';

/** {@link PopupStatsRegistry}: null while no source is registered, or when the source throws. */
export class PopupStatsSourceRegistry implements PopupStatsRegistry {
  #source: PopupStatsSource | null = null;

  get bound(): boolean {
    return this.#source !== null;
  }

  register(source: PopupStatsSource): void {
    this.#source = source;
  }

  async countsOf(
    context: CallContext,
    popupIds: readonly string[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<ReadonlyMap<string, PopupSpanCounts> | null> {
    try {
      return (await this.#source?.countsOf(context, popupIds, from, to)) ?? null;
    } catch {
      return null;
    }
  }
}
