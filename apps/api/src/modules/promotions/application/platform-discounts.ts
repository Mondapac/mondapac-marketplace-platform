import type { PromotionsSettings } from './ports/promotions-policy';
import { taxAllows } from '../domain/promotion';

/** What keeps the discounts the platform pays for from reaching buyers in a Market. */
export type PlatformDiscountsWait = 'tax-ruling';

/**
 * Why no buyer gets the first-order discount, or free delivery that the platform pays, whatever an
 * admin saves; null when nothing holds it. Read only: no settings use case changes it.
 */
export const platformDiscountsWait = (
  settings: PromotionsSettings,
  topic: 'platform-discounts' | 'platform-free-delivery',
): PlatformDiscountsWait | null => (taxAllows(settings.rules, topic) ? null : 'tax-ruling');
