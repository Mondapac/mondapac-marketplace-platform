import type { PromotionsSettings } from './ports/promotions-policy';
import { taxAllows } from '../domain/promotion';

/** What keeps the discounts the platform pays for from reaching buyers in a Market. */
export type PlatformDiscountsWait = 'tax-ruling';

/**
 * Why no buyer gets a platform-paid discount (free delivery, the first-order discount) whatever an
 * admin saves, or null when nothing holds them. Read only: no settings use case changes it.
 */
export const platformDiscountsWait = (
  settings: PromotionsSettings,
): PlatformDiscountsWait | null => (taxAllows(settings.rules, 'platform-discounts') ? null : 'tax-ruling');
