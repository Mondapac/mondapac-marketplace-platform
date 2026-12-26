import { localizedEntry } from '../shared/localized.ts';
import type { ActivityChoice } from './types.ts';

/** The activity's name in the seller's language, else the Market's default, else its code. */
export function activityName(
  choice: ActivityChoice,
  locale: string,
  defaultLocale: string,
): string {
  const found = localizedEntry(choice.names, locale);
  if (found === null) return choice.code;
  const own = found.locale.split('-')[0] === locale.split('-')[0];
  return own ? found.text : (choice.names[defaultLocale] ?? found.text);
}
