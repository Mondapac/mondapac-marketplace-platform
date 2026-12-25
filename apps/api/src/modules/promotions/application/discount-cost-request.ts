import type { Temporal } from '@mondapac/shared-kernel';
import {
  MAX_DISCOUNT_COST_WINDOW_DAYS,
  type DiscountCostRequest,
} from '../contracts/promotions-reporting.facade';

const DAY_MS = 86_400_000;

const isInstant = (value: unknown): value is Temporal.Instant =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { epochNanoseconds?: unknown }).epochNanoseconds === 'bigint';

/** A forward window of at most {@link MAX_DISCOUNT_COST_WINDOW_DAYS} days, and a currency code. */
export function isDiscountCostRequest(input: DiscountCostRequest): boolean {
  const window = input?.window;
  if (!isInstant(window?.from) || !isInstant(window.to)) return false;
  const span = window.to.epochMilliseconds - window.from.epochMilliseconds;
  if (!(span > 0) || span > MAX_DISCOUNT_COST_WINDOW_DAYS * DAY_MS) return false;
  return typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency);
}
