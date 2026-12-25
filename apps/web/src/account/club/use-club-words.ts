'use client';

import { useLocale, useTranslations } from 'next-intl';
import { formatDate } from '../../format/date.ts';
import { formatMoney } from '../../format/money.ts';
import { isolate, ltr } from '../../i18n/bidi.ts';
import { dateLocale, intlLocale, languageTag } from '../../i18n/locale.ts';
import type { Money } from '../../storefront/types.ts';
import type { Club, ClubBenefit, ClubCondition, ClubConditions, ClubPlan } from './club-api.ts';

// The words of the club card (membership plan v5.2 section 9). Every number comes from the API's
// answer; what the site has no words for is left unsaid, never guessed.

const NEARLY_A_YEAR = 330 * 24 * 60 * 60 * 1000;

/** The plan's name in the page's language, else in English, else any, else its key. */
export function planName({ names, key }: ClubPlan, locale: string): string {
  const tag = languageTag(locale);
  return (
    names[tag] ?? names[tag.split('-')[0] ?? tag] ?? names.en ?? Object.values(names)[0] ?? key
  );
}

const leaves = ({ items }: ClubConditions): readonly ClubCondition[] =>
  items.flatMap((item) => ('items' in item ? leaves(item) : [item]));

/** The conditions the card speaks of: what keeps the level when that is near or all there is, else the next one. */
function goalOf(
  club: Club,
): { readonly kind: 'keep' | 'next'; readonly conditions: ClubConditions } | null {
  if (
    club.keep !== null &&
    (club.next === null || (club.endsSoon && club.movedDownFrom === null))
  ) {
    return { kind: 'keep', conditions: club.keep };
  }
  return club.next === null ? null : { kind: 'next', conditions: club.next.conditions };
}

/** What the bar measures: the spend when it is one of the conditions, else the orders. */
export interface ClubMeasure {
  readonly percent: number;
  /** Where the level the buyer is on begins, when that is on the way. */
  readonly mark: { readonly percent: number; readonly label: string } | null;
  readonly start: string;
  readonly end: string;
  /** "A$318 of A$500", for a screen reader. */
  readonly text: string;
}

export interface ClubWords {
  readonly plan: string;
  /** The first thing the card says. */
  readonly headline: string;
  /** More of the same sentence: the other ways, or what brings the old level back. */
  readonly rest: string | null;
  /** "A$318 in the last 90 days." and until when the level is kept. */
  readonly notes: readonly string[];
  readonly measure: ClubMeasure | null;
}

/** The words of a card. `ordered`: the buyer has ordered before, so the next order is not the first. */
export function useClubWords(): {
  readonly wordsOf: (club: Club, ordered: boolean) => ClubWords;
  readonly benefitOf: (
    benefit: ClubBenefit,
    benefits: readonly ClubBenefit[],
  ) => { readonly label: string; readonly value: string; readonly note: string | null };
  readonly rulesOf: (club: Club) => readonly string[];
} {
  const t = useTranslations('account.club');
  const locale = useLocale();
  const tag = intlLocale(locale);
  const name = (plan: ClubPlan) => isolate(planName(plan, locale), locale);
  const listOf = (type: 'conjunction' | 'disjunction', parts: readonly string[]) =>
    new Intl.ListFormat(tag, { type }).format(parts);
  const percent = (bps: number) =>
    ltr(
      new Intl.NumberFormat(tag, { style: 'percent', maximumFractionDigits: 2 }).format(
        bps / 10_000,
      ),
      locale,
    );

  function wordsOf(club: Club, ordered: boolean): ClubWords {
    const money = (amount: number) =>
      formatMoney({ amount, currency: club.currency }, locale, { whole: true });
    const plan = name(club.plan);
    const day =
      club.lastDay === null
        ? null
        : formatDate(club.lastDay, locale, {
            day: 'numeric',
            month: 'long',
            // The year only when the day alone could be read as this year's.
            ...(Date.parse(club.lastDay) - Date.now() > NEARLY_A_YEAR ? { year: 'numeric' } : {}),
          });

    /** What is still missing: one text per way to get there; empty when done, null when not known. */
    const missing = (conditions: ClubConditions): readonly string[] | null => {
      const parts = conditions.items.map((item): string | null | undefined => {
        if ('items' in item) {
          const ways = missing(item);
          return ways === null ? undefined : ways.length === 0 ? null : listOf('disjunction', ways);
        }
        if (item.met) return null;
        if (item.kind === 'other' || item.have === null || item.need === null) return undefined;
        const left = Math.max(0, item.need - item.have);
        if (item.kind === 'spend') return t('more-spend', { amount: money(left) });
        return item.minOrder === null || item.minOrder === 0
          ? t('more-orders', { count: left })
          : t('more-orders-from', { count: left, amount: money(item.minOrder) });
      });
      const texts = parts.filter((part) => typeof part === 'string');
      if (conditions.mode === 'any') {
        if (parts.includes(null)) return [];
        return texts.length === 0 ? null : texts;
      }
      if (parts.includes(undefined)) return null;
      return texts.length === 0 ? [] : [listOf('conjunction', texts)];
    };

    const goal = goalOf(club);
    const ways = goal === null ? null : missing(goal.conditions);
    const [what, ...others] = ways ?? [];
    const any = listOf('disjunction', ways ?? []);
    const or = others.length === 0 ? null : t('or', { what: listOf('disjunction', others) });
    const counted = goal === null ? [] : leaves(goal.conditions);
    const none =
      counted.length > 0 && counted.every(({ have, kind }) => kind === 'other' || have === 0);
    const measured =
      counted.find(({ kind }) => kind === 'spend') ?? counted.find(({ kind }) => kind === 'orders');

    let headline: string;
    let rest: string | null = null;
    let saysDay = false;
    if (club.movedDownFrom !== null) {
      headline = t('now', { plan });
      if (what !== undefined && club.next?.plan.key === club.movedDownFrom.key) {
        rest = t('brings-back', { what: any, plan: name(club.movedDownFrom) });
      }
    } else if (goal?.kind === 'keep' && club.endsSoon && what !== undefined && day !== null) {
      headline = t('keep-by', { what, plan, day });
      rest = or;
      saysDay = true;
    } else if (club.next === null) {
      headline = day === null ? t('on', { plan }) : t('on-until', { plan, day });
      saysDay = true;
      if (goal !== null && ways !== null) {
        rest = what === undefined ? t('kept') : t('keeps-it', { what: any });
      }
    } else if (none && club.lastDay === null) {
      headline = t(ordered ? 'next-order' : 'first-order');
    } else if (what !== undefined) {
      headline = t('to-reach', { what, plan: name(club.next.plan) });
      rest = or;
    } else {
      headline = t('on', { plan });
    }

    const notes: string[] = [];
    if (measured?.have != null && !none) {
      const have =
        measured.kind === 'spend' ? money(measured.have) : t('orders', { count: measured.have });
      notes.push(
        goal?.kind === 'next' && measured.days !== null
          ? t('counted-days', { have, count: measured.days })
          : t('counted', { have }),
      );
    }
    if (day !== null && !saysDay) notes.push(t('kept-until', { plan, day }));

    let measure: ClubMeasure | null = null;
    if (goal !== null && measured?.have != null && measured.need !== null && measured.need > 0) {
      const { have, need, kind } = measured;
      const amount = (n: number) => (kind === 'spend' ? money(n) : t('orders', { count: n }));
      const target = goal.kind === 'keep' || club.next === null ? plan : name(club.next.plan);
      const at = (n: number) => Math.min(100, Math.round((n / need) * 1000) / 10);
      const from = kind === 'spend' && goal.kind === 'next' ? club.planSpend : null;
      measure = {
        percent: at(have),
        mark:
          from !== null && from > 0 && from < need
            ? { percent: at(from), label: t('point', { plan, amount: amount(from) }) }
            : null,
        start: kind === 'spend' ? money(0) : amount(0),
        end: t('point', { plan: target, amount: amount(need) }),
        text: t('progress-text', { have: amount(have), need: amount(need) }),
      };
    }
    return { plan, headline, rest, notes, measure };
  }

  function benefitOf(benefit: ClubBenefit, benefits: readonly ClubBenefit[]) {
    const money = (amount: Money) => formatMoney(amount, locale, { whole: true });
    if (benefit.key === 'delivery.free') {
      return {
        label: t('benefits.free-delivery'),
        value:
          benefit.minimum.amount === 0
            ? t('benefits.any-amount')
            : t('benefits.over', { amount: money(benefit.minimum) }),
        note:
          benefit.perMonth === null
            ? null
            : t('benefits.free-per-month', { count: benefit.perMonth }),
      };
    }
    if (benefit.key === 'delivery.discount') {
      const below = !benefit.always && benefits.some(({ key }) => key === 'delivery.free');
      return {
        label: t(below ? 'benefits.delivery-below' : 'benefits.delivery'),
        value: t('benefits.off', { percent: percent(benefit.rateBps) }),
        note: null,
      };
    }
    // 4 January 1970 was a Sunday.
    const weekday = new Intl.DateTimeFormat(dateLocale(locale), {
      weekday: 'long',
      timeZone: 'UTC',
    });
    const days = benefit.weekdays.map((n) => weekday.format(Date.UTC(1970, 0, 4 + n)));
    return {
      label: t('benefits.member-day', { days: listOf('conjunction', days) }),
      value: t('benefits.credit', { percent: percent(benefit.rateBps) }),
      note: t('benefits.credit-per-order', {
        amount: money(benefit.perOrder),
      }),
    };
  }

  /** How the level is counted, with the numbers of the buyer's own goal. */
  function rulesOf(club: Club): readonly string[] {
    const goal = goalOf(club);
    if (goal === null) return [];
    const counted = leaves(goal.conditions).filter(({ kind }) => kind !== 'other');
    if (counted.length === 0) return [];
    const orders = counted.find(({ kind }) => kind === 'orders');
    const days = counted.find((item) => item.days !== null)?.days ?? null;
    return [
      t('rules.what'),
      ...(orders?.minOrder == null || orders.minOrder === 0
        ? []
        : [
            t('rules.order-from', {
              amount: formatMoney({ amount: orders.minOrder, currency: club.currency }, locale, {
                whole: true,
              }),
            }),
          ]),
      t('rules.refund'),
      ...(days === null ? [] : [t('rules.end', { count: days })]),
    ];
  }

  return { wordsOf, benefitOf, rulesOf };
}
