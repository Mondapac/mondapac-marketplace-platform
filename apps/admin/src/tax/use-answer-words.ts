import { useLocale, useTranslations } from 'next-intl';
import { isolate } from '@mondapac/ui/format';
import type { AdviserAnswer } from './answers-types.ts';
import { marketDay } from './rates.ts';

/** Refusals whose words in `tax.error` speak of the tax rates. */
const OWN_WORDS: ReadonlySet<string> = new Set(['invalid', 'changed']);

/** The words the parts of the Adviser answers page share. */
export function useAnswerWords() {
  const t = useTranslations('tax-answers');
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  /** A day of the Market, such as the one on a letter. */
  const dayText = (day: string): string => marketDay(day, locale);
  return {
    dayText,
    letterLabel: ({ answeredOn, adviserName }: AdviserAnswer): string =>
      t('letter.of', { day: dayText(answeredOn), name: isolate(adviserName, locale) }),
    errorOf: (problem: string): string =>
      OWN_WORDS.has(problem) ? t(`error.${problem}`) : errors(problem),
  };
}
