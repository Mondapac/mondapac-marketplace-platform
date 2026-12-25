import type { CallContext } from '@mondapac/shared-kernel';
import type { WeeklyPeriod } from '../../domain/store-schedule';

/** What sellers needs of the Market's Order acceptance settings (ADR-0064 decisions 1 and 7). */
export interface MarketHours {
  /** The Market's switch: off, store hours have no effect and no page shows them (R18). */
  readonly enabled: boolean;
  /** The week of every store without hours of its own. */
  readonly week: readonly WeeklyPeriod[];
  /** The open minutes a Scheduled or Pickup order may wait for its answer. */
  readonly acceptanceMinutes: number;
}

/** Null when the settings cannot be read or are malformed: nothing is guessed. */
export interface MarketHoursSource {
  read(context: CallContext): Promise<MarketHours | null>;
}

export const MARKET_HOURS_SOURCE = Symbol('MARKET_HOURS_SOURCE');
