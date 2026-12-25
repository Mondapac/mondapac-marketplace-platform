import { minorUnitExponent, numberLocale, type Temporal } from '@mondapac/shared-kernel';
import type { NoticeChange, NoticeReward, ProgramNotice } from '../../loyalty';
import {
  fill,
  POINTS_CHANGE_ROWS,
  renderTemplate,
  type PointsChangeRow,
  type RenderedMessage,
  type TranslatedTexts,
} from '../domain/message-templates';
import { mailAmount, plainLine } from '../domain/order-mail';

// The mail that tells a buyer with points what gets worse, before it starts (marketing plan R20). It
// names every loss and nothing else; the texts are in `../domain/message-templates.ts`.

type Values = Readonly<Record<string, string>>;
type Row = (id: PointsChangeRow, values?: Values) => string;

/** The day the change starts, as a buyer reads it: "26 February 2027". */
const mailDay = (at: Temporal.Instant, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone }).format(at.epochMilliseconds);

/** The row's texts in the buyer's language, or null when one is missing: a mail never mixes two. */
function rowsIn(translated: TranslatedTexts): Readonly<Record<string, string>> | null {
  const own = Object.keys(POINTS_CHANGE_ROWS).map((id): [string, string | undefined] => {
    const key = `notifications.points-change.${id}`;
    // One line each, whatever a translator typed.
    const text = Object.hasOwn(translated, key) ? translated[key] : undefined;
    return [id, text?.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim()];
  });
  return own.every((pair): pair is [string, string] => (pair[1] ?? '') !== '')
    ? Object.fromEntries(own)
    : null;
}

/** The subject and the text of the mail are both there in the buyer's language. */
const hasFrame = (translated: TranslatedTexts): boolean =>
  ['subject', 'body'].every((part) => {
    const key = `notifications.points-change.${part}`;
    return Object.hasOwn(translated, key) && translated[key]?.trim() !== '';
  });

/** Whether a limit got tighter; null is no limit. */
const tighter = (before: number | null, after: number | null): after is number =>
  after !== null && (before === null || after < before);

function changeRows(notice: ProgramNotice, locale: string, row: Row): readonly string[] {
  const money = (amount: bigint) => mailAmount({ amount, currency: notice.currency }, locale);
  const count = (value: number) => new Intl.NumberFormat(numberLocale(locale)).format(value);
  /** Hundredths of a point: 175 is "1.75". */
  const rate = (hundredths: number) => count(hundredths / 100);
  /** What a rate is counted for: one dollar, one yen. */
  const unit = money(10n ** BigInt(minorUnitExponent(notice.currency)));
  const planName = (id: string) => {
    const name = notice.planNames.get(id);
    return name === undefined ? row('older-plan') : plainLine(name);
  };

  function rateRow(change: Extract<NoticeChange, { kind: 'RATE' }>): string {
    // A retired plan keeps its rate and may still have members, so it is an exception too.
    const [known, older] = [true, false].map((has) =>
      change.otherPlanIds.filter((id) => notice.planNames.has(id) === has),
    ) as [string[], string[]];
    const except = [...known.map(planName), ...(older.length > 0 ? [row('older-plans')] : [])].join(
      ', ',
    );
    const buyers =
      change.planId !== null
        ? planName(change.planId)
        : except === ''
          ? row('everyone')
          : row('except', { plans: except });
    const [from, to] = [change.fromMinor, change.belowMinor];
    const who =
      to === null
        ? from === 0n
          ? buyers
          : row('from', { who: buyers, from: money(from) })
        : from === 0n
          ? row('below', { who: buyers, to: money(to) })
          : row('between', { who: buyers, from: money(from), to: money(to) });
    return row(change.after === 100 ? 'rate-one' : 'rate', {
      who,
      unit,
      before: rate(change.before),
      after: rate(change.after),
    });
  }

  function nameOf({ benefit }: NoticeReward): string {
    switch (benefit.kind) {
      case 'COUPON': {
        const amount = money(benefit.amountMinor);
        return benefit.minSpendMinor === 0n
          ? row('coupon', { amount })
          : row('coupon-over', { amount, least: money(benefit.minSpendMinor) });
      }
      case 'FREE_DELIVERY':
        return benefit.minSpendMinor === 0n
          ? row('delivery')
          : row('delivery-over', { least: money(benefit.minSpendMinor) });
      case 'STORE_CREDIT':
        return row('credit', { amount: money(benefit.amountMinor) });
      case 'PLAN': {
        const plan = planName(benefit.planId);
        return benefit.months === 1
          ? row('plan-one', { plan })
          : row('plan', { months: count(benefit.months), plan });
      }
    }
  }

  function worseRows(before: NoticeReward, after: NoticeReward): string[] {
    const [was, is] = [nameOf(before), nameOf(after)];
    const [old, now] = [before.benefit, after.benefit];
    const rows: string[] = [];
    if (was !== is) rows.push(row('becomes', { before: was, after: is }));
    if (after.points > before.points) {
      rows.push(
        row('dearer', { reward: is, before: count(before.points), after: count(after.points) }),
      );
    }
    if ('days' in old && 'days' in now && now.days < old.days) {
      rows.push(row('days', { reward: is, before: count(old.days), after: count(now.days) }));
    }
    if (tighter(before.perMonth, after.perMonth)) {
      rows.push(
        row(after.perMonth === 1 ? 'month-one' : 'month', {
          reward: is,
          after: count(after.perMonth),
        }),
      );
    }
    if (tighter(before.perYear, after.perYear)) {
      rows.push(
        row(after.perYear === 1 ? 'year-one' : 'year', { reward: is, after: count(after.perYear) }),
      );
    }
    if (
      old.kind === 'PLAN' &&
      now.kind === 'PLAN' &&
      old.freeDeliveriesPerMonth !== now.freeDeliveriesPerMonth &&
      // As the loss is judged: "as in the plan" cannot be compared with a number.
      (old.freeDeliveriesPerMonth === null ||
        now.freeDeliveriesPerMonth === null ||
        now.freeDeliveriesPerMonth < old.freeDeliveriesPerMonth)
    ) {
      const free = now.freeDeliveriesPerMonth;
      rows.push(
        free === null
          ? row('deliveries-plan', { reward: is })
          : row('deliveries', { reward: is, after: count(free) }),
      );
    }
    return rows;
  }

  const rows = notice.changes.flatMap((change): string[] => {
    switch (change.kind) {
      case 'RATE':
        return [rateRow(change)];
      case 'REWARD_REMOVED':
        return [row('removed', { reward: nameOf(change.reward) })];
      case 'REWARD_WORSE':
        return worseRows(change.before, change.after);
      case 'LIFE':
        return [
          row(change.after === 1 ? 'life-one' : 'life', {
            before: count(change.before),
            after: count(change.after),
          }),
        ];
    }
  });
  // Two retired plans can read the same.
  return [...new Set(rows)];
}

export function pointsChangeMail(input: {
  readonly notice: ProgramNotice;
  readonly pointsUrl: string;
  readonly locale: string;
  /** The buyer's language, when Published: the Reviewed texts; absent = English. */
  readonly translated?: TranslatedTexts | undefined;
}): RenderedMessage {
  const { notice, pointsUrl, locale } = input;
  // The rows and the frame come from one language: both are there, or the mail is English.
  const { translated } = input;
  const own = translated === undefined || !hasFrame(translated) ? null : rowsIn(translated);
  const compose = (texts: Readonly<Record<string, string>>, frame?: TranslatedTexts) =>
    renderTemplate(
      'points-change',
      locale,
      {
        name: plainLine(notice.pointsName),
        day: mailDay(notice.startsAt, locale, notice.timeZone),
        rows: changeRows(notice, locale, (id, values = {}) => fill(texts[id] ?? '', values)).join(
          '\n',
        ),
        pointsUrl,
      },
      frame,
    );
  return own === null ? compose(POINTS_CHANGE_ROWS) : compose(own, translated);
}
