'use client';

import { DataList } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { numberFormat, partsText } from '../shared/intl.ts';
import { decimalsOf, formatMinor } from '../wallet/money.ts';
import { rateText } from './program-form.ts';
import type {
  Activities,
  ActivityKind,
  ActivityLoss,
  ActivityWay,
  PlanColumn,
  ProgramDraft,
  ProgramLoss,
  Reward,
} from './types.ts';

/** The program in words: the same sentences on the page, in the dialog and in the history. */
export function useProgramWords(plans: readonly PlanColumn[], currency: string) {
  const t = useTranslations('points-program.words');
  const locale = useLocale();
  const money = (minor: string) => formatMinor(minor, currency, locale);
  /** So many whole units of the currency: "$100.00". */
  const major = (units: number) => money(`${units}${'0'.repeat(decimalsOf(currency) ?? 2)}`);
  const count = (value: number | string) => numberFormat(locale, {}).format(BigInt(value));
  const planName = (id: string | null) =>
    id === null ? t('no-plan') : (plans.find((one) => one.id === id)?.name ?? t('retired-plan'));
  const range = (fromMinor: string) =>
    fromMinor === '0' ? t('any-amount') : t('from', { amount: money(fromMinor) });

  function reward(one: Reward): string {
    switch (one.kind) {
      case 'COUPON':
        return t('coupon', {
          amount: money(one.amountMinor ?? '0'),
          least: money(one.minSpendMinor ?? '0'),
        });
      case 'FREE_DELIVERY':
        return one.minSpendMinor === '0' || one.minSpendMinor === undefined
          ? t('delivery')
          : t('delivery-over', { least: money(one.minSpendMinor) });
      case 'STORE_CREDIT':
        return t('credit', { amount: money(one.amountMinor ?? '0') });
      case 'PLAN':
        return t('plan', { count: one.months ?? 1, plan: planName(one.planId ?? null) });
    }
  }
  /** What else holds for it: how long it is good for and how often a buyer may take it. */
  const terms = (one: Reward): string =>
    partsText(
      [
        one.days === undefined ? null : t('days', { count: one.days }),
        one.kind !== 'PLAN'
          ? null
          : one.freeDeliveriesPerMonth == null
            ? t('deliveries-of-plan')
            : t('deliveries', { count: one.freeDeliveriesPerMonth }),
        one.perMonth === null ? null : t('per-month', { count: one.perMonth }),
        one.perYear === null ? null : t('per-year', { count: one.perYear }),
        one.perMonth === null && one.perYear === null ? t('no-limit') : null,
      ].filter((part) => part !== null),
      locale,
    );
  const whole = (one: Reward) => `${reward(one)} (${terms(one)})`;
  function loss(one: ProgramLoss, before: readonly Reward[], after: readonly Reward[]): string {
    if (one.kind === 'LIFE') return t('loss.life', { before: one.before, after: one.after });
    if (one.kind === 'RATE') {
      return t('loss.rate', {
        plan: planName(one.planId),
        range: range(one.fromMinor),
        before: rateText(one.before),
        after: rateText(one.after),
      });
    }
    const was = before.find(({ id }) => id === one.rewardId);
    const is = after.find(({ id }) => id === one.rewardId);
    if (was === undefined || is === undefined || one.change === 'REMOVED') {
      return t('loss.removed', { reward: was === undefined ? t('a-reward') : reward(was) });
    }
    return one.change === 'DEARER'
      ? t('loss.dearer', {
          reward: reward(was),
          before: count(was.points),
          after: count(is.points),
        })
      : t('loss.worse', { before: whole(was), after: whole(is) });
  }
  /** "100 points · Once": what a way gives and how often. */
  const wayTerms = ({ points, perMonth, shops, kind }: ActivityWay): string =>
    [
      t('points', { points }),
      ...(shops === null ? [] : [t('way-shops', { shops })]),
      perMonth !== null
        ? t('per-month', { count: perMonth })
        : t(kind === 'SHOPS_IN_MONTH' ? 'way-monthly' : 'way-once'),
    ].join(' · ');
  function activityLoss(
    { kind, change }: ActivityLoss,
    before: Activities | null,
    after: Activities | null,
  ): string {
    if (kind === null) {
      return t('loss.month-cap', {
        before: count(before?.monthCap ?? 0),
        after: after?.monthCap ?? 0,
      });
    }
    const way = t(`way.${kind}`);
    const of = (terms: Activities | null) => terms?.ways.find((one) => one.kind === kind);
    const [was, is] = [of(before), of(after)];
    if (change === 'REMOVED' || was === undefined || is === undefined) {
      return t('loss.removed', { reward: way });
    }
    if (change === 'LESS') {
      return t('loss.less', { way, before: count(was.points), after: is.points });
    }
    return was.shops === null
      ? t('loss.way-times', { way, before: was.perMonth ?? 1, after: is.perMonth ?? 1 })
      : t('loss.way-shops', { way, before: was.shops, after: is.shops ?? 1 });
  }
  return {
    money,
    major,
    count,
    planName,
    range,
    reward,
    terms,
    loss,
    wayName: (kind: ActivityKind) => t(`way.${kind}`),
    wayTerms,
    activityLoss,
  };
}
export type ProgramWords = ReturnType<typeof useProgramWords>;

/** A whole version to read: its rates by order amount, its rewards and the life of points. */
export function ProgramSummary({
  terms,
  words,
}: {
  readonly terms: ProgramDraft;
  readonly words: ProgramWords;
}) {
  const locale = useLocale();
  const t = useTranslations('points-program.words');
  const rates = terms.rates.filter(({ on }) => on);
  const rewards = terms.rewards.filter(({ on }) => on);
  const { activities } = terms;
  const ways = activities?.ways.filter(({ on }) => on) ?? [];
  return (
    <DataList
      missing={t('none')}
      variant="stacked"
      rows={[
        ...rates.map(({ fromMinor, base, plans }) => ({
          label: t('rates', { unit: words.major(1), range: words.range(fromMinor) }),
          value: partsText(
            [
              t('rate', { plan: words.planName(null), rate: rateText(base) }),
              ...Object.entries(plans).map(([id, rate]) =>
                t('rate', { plan: words.planName(id), rate: rateText(rate) }),
              ),
            ],
            locale,
          ),
        })),
        {
          label: t('ways'),
          value:
            activities === null || ways.length === 0 ? null : (
              <ul className="flex flex-col gap-1">
                {ways.map((way) => (
                  <li key={way.kind}>
                    {t('way-line', { way: words.wayName(way.kind), terms: words.wayTerms(way) })}
                  </li>
                ))}
                <li>
                  {t('ways-most', {
                    cap: words.count(activities.monthCap),
                    budget: words.count(activities.monthBudget),
                  })}
                </li>
              </ul>
            ),
        },
        {
          label: t('rewards'),
          value:
            rewards.length === 0 ? null : (
              <ul className="flex flex-col gap-1">
                {rewards.map((one, index) => (
                  <li key={one.id ?? index}>
                    {t('reward', { reward: words.reward(one), points: one.points })}
                  </li>
                ))}
              </ul>
            ),
        },
        { label: t('life'), value: t('life-value', { count: terms.expiryMonths }) },
      ]}
    />
  );
}

/** What a change takes away from buyers. */
export function LossList({
  losses,
  before,
  after,
  words,
}: {
  readonly losses: readonly ProgramLoss[];
  /** The rewards buyers have now. */
  readonly before: readonly Reward[];
  /** The rewards of the change. */
  readonly after: readonly Reward[];
  readonly words: ProgramWords;
}) {
  return (
    <ul className="flex list-disc flex-col gap-1 ps-5">
      {losses.map((one, index) => (
        <li key={index}>{words.loss(one, before, after)}</li>
      ))}
    </ul>
  );
}

/** What a change takes away from the ways to earn beside a purchase. */
export function ActivityLossList({
  losses,
  before,
  after,
  words,
}: {
  readonly losses: readonly ActivityLoss[];
  readonly before: Activities | null;
  readonly after: Activities | null;
  readonly words: ProgramWords;
}) {
  return (
    <ul className="flex list-disc flex-col gap-1 ps-5">
      {losses.map((one) => (
        <li key={`${one.kind} ${one.change}`}>{words.activityLoss(one, before, after)}</li>
      ))}
    </ul>
  );
}
