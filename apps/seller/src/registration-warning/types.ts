// Answer of GET reporting/seller/registration-warning (apps/api seller-registration-warning.dto.ts):
// whether the seller's own sales come near the limit from which it must register for tax.

export const REGISTRATION_WARNING_PATH = 'reporting/seller/registration-warning';
/** Who may read it: the warning says how much the store sells. */
export const REGISTRATION_WARNING_PERMISSION = 'ordering.seller-order.view';

export const REGISTRATION_WARNING_STATES = ['reached', 'near', 'expected'] as const;

export interface RegistrationWarningView {
  readonly state: (typeof REGISTRATION_WARNING_STATES)[number];
  readonly currency: string;
  /** Amounts in minor units, without tax. */
  readonly threshold: string;
  readonly lastTwelveMonths: string;
  readonly nextTwelveMonths: string;
  readonly projectedFromDays: number;
  readonly refundsSubtracted: boolean;
}

const isMinor = (value: unknown): value is string =>
  typeof value === 'string' && /^\d+$/.test(value);

/** What the notice shows; null for no warning, and for an answer this page does not know. */
export function registrationWarningOf(body: unknown): RegistrationWarningView | null {
  if (typeof body !== 'object' || body === null) return null;
  const { currency, warning } = body as Record<string, unknown>;
  if (typeof currency !== 'string' || typeof warning !== 'object' || warning === null) return null;
  const { threshold, lastTwelveMonths, nextTwelveMonths, projectedFromDays, refundsSubtracted } =
    warning as Record<string, unknown>;
  const state = REGISTRATION_WARNING_STATES.find(
    (one) => one === (warning as Record<string, unknown>)['state'],
  );
  if (
    state === undefined ||
    !isMinor(threshold) ||
    !isMinor(lastTwelveMonths) ||
    !isMinor(nextTwelveMonths) ||
    typeof projectedFromDays !== 'number' ||
    typeof refundsSubtracted !== 'boolean'
  ) {
    return null;
  }
  return {
    ...{ state, currency, threshold, lastTwelveMonths, nextTwelveMonths },
    ...{ projectedFromDays, refundsSubtracted },
  };
}
