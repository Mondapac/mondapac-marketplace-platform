import type { ActivityChoice } from './types.ts';

/** The activity's name in the seller's language, else the Market's default, else its code. */
export function activityName(
  choice: ActivityChoice,
  locale: string,
  defaultLocale: string,
): string {
  return (
    choice.names[locale] ??
    choice.names[defaultLocale] ??
    Object.values(choice.names)[0] ??
    choice.code
  );
}
