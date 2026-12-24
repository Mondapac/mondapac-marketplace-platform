import type { useTranslations } from 'next-intl';
import { ltr } from '../i18n/bidi.ts';
import { intlLocale } from '../i18n/locale.ts';
import { formatMoney } from '../format/money.ts';
import type { PlanBenefit, PlanOffer, PlanView } from '../storefront/types.ts';

// The words of a plan's offers and benefits, for the cards and the comparison table. Numbers come
// from the plan; a benefit in force with a count of zero is not offered as one.

export type PlanWords = ReturnType<typeof useTranslations<'plans'>>;

const numberIn = (locale: string) => (value: number) =>
  ltr(new Intl.NumberFormat(intlLocale(locale)).format(value), locale);

export const percentOf = (rateBps: number, locale: string): string =>
  ltr(
    new Intl.NumberFormat(intlLocale(locale), {
      style: 'percent',
      maximumFractionDigits: 2,
    }).format(rateBps / 10_000),
    locale,
  );

/** One way to get a plan: its price line and what goes with it. */
export function offerWords(
  offer: PlanOffer,
  t: PlanWords,
  locale: string,
): { readonly price?: string; readonly per: string; readonly trial?: string } {
  if (offer.price === undefined) return { per: t('offer.invite') };
  const { months } = offer;
  return {
    price: formatMoney(offer.price, locale, { whole: true }),
    per: offer.kind === 'pass' ? t('offer.pass', { months }) : t('offer.fee', { months }),
    ...(offer.trialDays > 0 ? { trial: t('offer.trial', { days: offer.trialDays }) } : {}),
  };
}

/** The benefit lines of a card, in the plan's own order. */
export function benefitLines(
  benefits: readonly PlanBenefit[],
  t: PlanWords,
  locale: string,
): readonly string[] {
  const number = numberIn(locale);
  return benefits.flatMap((benefit): string[] => {
    switch (benefit.key) {
      case 'commission.rate':
        return [t('line.commission', { rate: percentOf(benefit.rateBps, locale) })];
      case 'catalog.photo-studio':
        return benefit.cutouts === 0
          ? []
          : [t(`line.cutout-${benefit.mode}`, { count: number(benefit.cutouts) })];
      case 'assistant.seller':
        return [
          ...(benefit.messages === 0
            ? []
            : [t('line.messages', { count: number(benefit.messages) })]),
          ...(benefit.files === 0
            ? []
            : [t('line.files', { count: number(benefit.files), rows: number(benefit.rows) })]),
          ...benefit.features.map((feature) => t(`feature.${feature}`)),
        ];
    }
  });
}

/** A row of the comparison: one fact of every plan, `null` where the plan does not have it. */
export interface ComparisonRow {
  readonly id: string;
  readonly label: string;
  readonly values: readonly (string | true | null)[];
}

const FEATURES = ['price-list', 'bulk-edit', 'today', 'photo-pdf'] as const;

type BenefitOf<K extends PlanBenefit['key']> = Extract<PlanBenefit, { key: K }>;

/**
 * The rows of a comparison: how a plan is paid for, then every benefit. `keys` keeps the benefits
 * an admin chose, in that order; the price row always stays.
 */
export function comparisonRows(
  plans: readonly PlanView[],
  t: PlanWords,
  locale: string,
  options: { readonly keys?: readonly string[]; readonly onlyDifferences: boolean },
): readonly ComparisonRow[] {
  const number = numberIn(locale);
  const row = <K extends PlanBenefit['key']>(
    key: K,
    id: string,
    label: string,
    value: (benefit: BenefitOf<K>) => string | true | null,
  ): ComparisonRow => ({
    id: `${key}.${id}`,
    label,
    values: plans.map((plan) => {
      const found = plan.benefits.find((benefit): benefit is BenefitOf<K> => benefit.key === key);
      return found === undefined ? null : value(found);
    }),
  });
  const some = (value: number) => (value === 0 ? null : number(value));
  const groups: Readonly<Record<PlanBenefit['key'], readonly ComparisonRow[]>> = {
    'commission.rate': [
      row('commission.rate', 'rate', t('row.commission'), (benefit) =>
        percentOf(benefit.rateBps, locale),
      ),
    ],
    'assistant.seller': [
      row('assistant.seller', 'messages', t('row.messages'), (benefit) => some(benefit.messages)),
      row('assistant.seller', 'files', t('row.files'), (benefit) => some(benefit.files)),
      row('assistant.seller', 'rows', t('row.rows'), (benefit) =>
        benefit.files === 0 ? null : some(benefit.rows),
      ),
      ...FEATURES.map((feature) =>
        row('assistant.seller', feature, t(`feature.${feature}`), (benefit) =>
          benefit.features.includes(feature) ? true : null,
        ),
      ),
    ],
    'catalog.photo-studio': [
      row('catalog.photo-studio', 'cutouts', t('row.cutouts'), (benefit) => some(benefit.cutouts)),
      row('catalog.photo-studio', 'mode', t('row.cutout-mode'), (benefit) =>
        benefit.cutouts === 0 ? null : t(`row.mode-${benefit.mode}`),
      ),
    ],
  };
  const known = Object.keys(groups) as PlanBenefit['key'][];
  const keys =
    options.keys === undefined
      ? known
      : options.keys.flatMap((key) => known.find((entry) => entry === key) ?? []);
  const either = new Intl.ListFormat(intlLocale(locale), { type: 'disjunction' });
  const price: ComparisonRow = {
    id: 'price',
    label: t('row.price'),
    values: plans.map((plan) => {
      const lines = plan.offers.map((offer) => {
        const words = offerWords(offer, t, locale);
        return words.price === undefined ? words.per : `${words.price} ${words.per}`;
      });
      if (lines.length > 0) return either.format(lines);
      return plan.isDefault ? t('starts-short') : t('no-price');
    }),
  };
  return [price, ...keys.flatMap((key) => groups[key])].filter(
    ({ values }) =>
      values.some((value) => value !== null) &&
      (!options.onlyDifferences || new Set(values).size > 1),
  );
}
