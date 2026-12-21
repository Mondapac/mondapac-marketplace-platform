import { call, isRecord, type ApiResult } from '../account/customer-api.ts';

// The buyer's "Report a mistake" on a product's diet and allergen facts (diet and allergen plan
// section 8; API `catalog.report-diet-mistake`, DA2 part 4), made from the browser through the
// same-origin relay with the session's CSRF token. One reason code, never free text.

/** The reasons the API takes, in the order the form lists them. */
export const FOOD_REPORT_REASONS = [
  'allergen-not-listed',
  'allergen-listed-wrongly',
  'diet-label-wrong',
  'nutrition-wrong',
  'ingredients-wrong',
  'other',
] as const;
export type FoodReportReason = (typeof FOOD_REPORT_REASONS)[number];

/**
 * `POST catalog/food-facts/reports`. A repeat of the same report is the same answer, and the
 * answer never says whether the report opened a check or joined one.
 */
export function reportFoodMistake(
  productId: string,
  reason: FoodReportReason,
): Promise<ApiResult<true>> {
  return call('POST', 'catalog/food-facts/reports', { productId, reason }, (json) =>
    isRecord(json) && json.reported === true ? true : undefined,
  );
}
