import { useLocale, useTranslations } from 'next-intl';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import type { AnswerStep } from './answers-types.ts';
import { ownStatusOf, type OwnPeriod } from './own-registration-types.ts';
import { marketDay } from './rates.ts';

/** Refusals whose words in `tax.error` speak of the tax rates or the rules. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  'invalid',
  'changed',
  'start-invalid',
  'second-admin-no-step',
]);

/** The words the parts of Mondapac's own registration share. */
export function useOwnWords() {
  const t = useTranslations('tax-settings.own');
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  const format = usePanelFormat();
  const dayText = (day: string): string => marketDay(day, locale);
  return {
    dayText,
    /** "Registered from 1 Jul 2027". */
    nameOf: ({ registered, startsOn }: Pick<OwnPeriod, 'registered' | 'startsOn'>): string =>
      t(`from.${ownStatusOf(registered)}`, { day: dayText(startsOn) }),
    /** Who did a step and when. */
    stepText: (step: AnswerStep | null): string =>
      step === null
        ? ''
        : t('by-at', {
            name: step.by ?? t('unknown-admin'),
            at: format.dateTime(new Date(step.at), { dateStyle: 'medium', timeStyle: 'short' }),
          }),
    errorOf: (problem: string): string =>
      OWN_WORDS.has(problem) ? t(`error.${problem}`) : errors(problem),
  };
}
