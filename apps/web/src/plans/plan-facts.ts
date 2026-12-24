import type { useTranslations } from 'next-intl';
import { ltr } from '../i18n/bidi.ts';
import { intlLocale } from '../i18n/locale.ts';
import { formatMoney } from '../format/money.ts';
import type {
  PlanBenefit,
  PlanCondition,
  PlanConditions,
  PlanOffer,
  PlanView,
} from '../storefront/types.ts';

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

/** Conditions as one phrase: "$250 spent in 90 days or 5 orders in 90 days". */
export function conditionPhrase(
  item: PlanCondition | PlanConditions,
  t: PlanWords,
  locale: string,
): string {
  if ('items' in item) {
    return new Intl.ListFormat(intlLocale(locale), {
      type: item.mode === 'any' ? 'disjunction' : 'conjunction',
    }).format(item.items.map((each) => conditionPhrase(each, t, locale)));
  }
  const { days } = item;
  if (item.key === 'orders.spend') {
    return t('condition.spend', {
      amount: formatMoney(item.amount, locale, { whole: true }),
      days,
    });
  }
  return item.minOrder.amount === 0
    ? t('condition.orders', { count: item.count, days })
    : t('condition.orders-from', {
        count: item.count,
        days,
        amount: formatMoney(item.minOrder, locale, { whole: true }),
      });
}

/** The conditions of a card: what they are for, and one line for each. */
export function conditionBlocks(
  plan: PlanView,
  t: PlanWords,
  locale: string,
): readonly { readonly lead: string; readonly lines: readonly string[] }[] {
  // A plan that is also sold: its conditions are the other way to get it.
  const entry = plan.offers.length === 0 ? 'entry' : 'entry-or';
  return (['audience', 'entry', 'stay'] as const).flatMap((part) => {
    const tree = plan[part];
    if (tree === undefined) return [];
    const count = tree.items.length === 1 ? 'one' : tree.mode;
    return [
      {
        lead: t(`when.${part === 'entry' ? entry : part}.${count}`),
        lines: tree.items.map((item) => conditionPhrase(item, t, locale)),
      },
    ];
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
 * The rows of a comparison: how a plan is paid for, its conditions, then every benefit. `keys` keeps
 * the benefits an admin chose, in that order; the price and the conditions always stay.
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
      if (plan.isDefault) return t('starts-short');
      return t(plan.entry === undefined ? 'no-price' : 'no-payment');
    }),
  };
  const conditions = (['audience', 'entry', 'stay'] as const)
    .filter((part) => plans.some((plan) => plan[part] ?? (part === 'stay' && plan.entry)))
    .map((part): ComparisonRow => ({
      id: part,
      label: t(`row.${part}`),
      values: plans.map(({ [part]: tree, entry, isDefault }) => {
        if (tree !== undefined) return conditionPhrase(tree, t, locale);
        if (part === 'audience') return t('for-everyone');
        if (part === 'entry') return isDefault ? t('starts-short') : null;
        // No condition to stay: the ones to enter are checked again.
        return entry === undefined ? null : t('stay-same');
      }),
    }));
  return [price, ...conditions, ...keys.flatMap((key) => groups[key])].filter(
    ({ values }) =>
      values.some((value) => value !== null) &&
      (!options.onlyDifferences || new Set(values).size > 1),
  );
}
