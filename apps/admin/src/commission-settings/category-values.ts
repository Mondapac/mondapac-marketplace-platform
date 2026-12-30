import { useLocale, useTranslations } from 'next-intl';
import { percentInput, percentOf } from '../tax/rates.ts';
import type { CategoriesPage, Difference } from './category-types.ts';
import { typedValue } from './values.ts';

/** How a category's commission compares with the general rate; `none`: it follows the category above. */
export type DifferenceKind = 'higher' | 'lower' | 'general' | 'none';

export function kindOf(difference: Difference): DifferenceKind {
  if (difference === null) return 'none';
  if (difference === 0) return 'general';
  return difference > 0 ? 'higher' : 'lower';
}

/** The kind that takes points. */
export const takesPoints = (kind: DifferenceKind | ''): kind is 'higher' | 'lower' =>
  kind === 'higher' || kind === 'lower';

export const pointsInput = (difference: Difference): string =>
  difference === null || difference === 0 ? '' : percentInput(Math.abs(difference));

/** What the form says as the difference the API takes; undefined: no kind yet, or no such points. */
export function differenceOf(
  kind: DifferenceKind | '',
  points: string,
  max: number,
): Difference | undefined {
  if (kind === '') return undefined;
  if (kind === 'none') return null;
  if (kind === 'general') return 0;
  const typed = typedValue({ name: 'rateBps', min: 1, max, higherIsWorse: true }, points);
  if (typed === null) return undefined;
  return kind === 'higher' ? typed : -typed;
}

/** The rate with the points: never under 0 or over the highest rate, as the API counts it. */
export const rateWith = (
  { generalRateBps, maxDifferenceBps }: Pick<CategoriesPage, 'generalRateBps' | 'maxDifferenceBps'>,
  points: number,
): number => Math.min(Math.max(generalRateBps + points, 0), maxDifferenceBps);

/** Whether a category has one above it that it can follow. */
export const hasParent = (path: string): boolean => path.includes(' > ');

/** A difference in words: "3 points higher", "The general rate", "No difference of its own". */
export function useDifferenceWords() {
  const t = useTranslations('commission-settings.categories');
  const locale = useLocale();
  return {
    percent: (bps: number) => percentOf(bps, locale),
    differenceText: (difference: Difference): string => {
      const kind = kindOf(difference);
      return t(`value.${kind}`, {
        count: Math.abs(difference ?? 0) / 100,
        points: percentInput(Math.abs(difference ?? 0)),
      });
    },
  };
}
