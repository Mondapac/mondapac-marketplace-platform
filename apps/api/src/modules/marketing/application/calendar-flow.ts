import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { OccasionDatesConfirmed } from '../domain/audit';
import {
  campaignStateOf,
  isOccasionYear,
  type CampaignRecord,
  type CampaignState,
  type FieldIssue,
} from '../domain/campaign';
import {
  MAX_OCCASION_DAYS,
  calendarOccasions,
  occasionYears,
  plainDateOf,
  type CalendarOccasion,
} from '../domain/occasion';
import type { MarketingFailure } from './failures';
import type { MarketingDependencies } from './marketing-dependencies';
import type { OccasionDatesRecord } from './ports/occasion-dates.repository';
import { invalid, opened } from './shared';

/** The longest page of the calendar: 13 months. */
export const MAX_CALENDAR_DAYS = 400;
/** The most campaigns one page shows; `truncated` says when there are more. */
export const MAX_CALENDAR_CAMPAIGNS = 200;

export interface MarketingCalendar {
  readonly from: Temporal.PlainDate;
  readonly to: Temporal.PlainDate;
  readonly timeZone: string;
  readonly campaigns: readonly {
    readonly campaign: CampaignRecord;
    readonly state: CampaignState;
  }[];
  readonly truncated: boolean;
  readonly occasions: readonly CalendarOccasion[];
}

/** The first instant of a day in a zone (midnight may not exist on a clock change). */
const startOf = (day: Temporal.PlainDate, timeZone: string): Temporal.Instant =>
  day.toZonedDateTime(timeZone).toInstant();

/** The campaigns and occasions between two days of the Market, both included. */
export async function readCalendar(
  deps: MarketingDependencies,
  context: CallContext,
  input: { readonly from?: unknown; readonly to?: unknown },
): Promise<Result<MarketingCalendar, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { occasions, timeZone } = open.value.settings;
  const from = plainDateOf(input.from);
  const to = plainDateOf(input.to);
  if (from === null || to === null) {
    const fields: FieldIssue[] = [];
    if (from === null) fields.push({ path: 'from', code: 'format' });
    if (to === null) fields.push({ path: 'to', code: 'format' });
    return invalid(fields);
  }
  const days = from.until(to, { largestUnit: 'days' }).days + 1;
  if (days < 1 || days > MAX_CALENDAR_DAYS) return invalid([{ path: 'to', code: 'range' }]);

  return deps.unitOfWork.run<MarketingCalendar, MarketingFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const window = {
        from: startOf(from, timeZone),
        to: startOf(to.add({ days: 1 }), timeZone),
      };
      const found = await deps.campaigns.overlapping(
        context.market,
        window,
        MAX_CALENDAR_CAMPAIGNS + 1,
      );
      const confirmed = await deps.occasionDates.ofYears(
        context.market,
        occasionYears(occasions, from, to),
      );
      return ok({
        from,
        to,
        timeZone,
        campaigns: found
          .slice(0, MAX_CALENDAR_CAMPAIGNS)
          .map((campaign) => ({ campaign, state: campaignStateOf(campaign, now) })),
        truncated: found.length > MAX_CALENDAR_CAMPAIGNS,
        occasions: calendarOccasions(
          occasions,
          confirmed,
          from,
          to,
          now.toZonedDateTimeISO(timeZone).toPlainDate(),
        ),
      });
    },
    { readOnly: true },
  );
}

/**
 * Stores the dates an admin confirmed for an occasion in one year; confirming again corrects them.
 * Campaigns keep their own dates.
 */
export async function confirmOccasionDates(
  deps: MarketingDependencies,
  context: CallContext,
  input: {
    readonly key?: unknown;
    readonly year?: unknown;
    readonly startsOn?: unknown;
    readonly endsOn?: unknown;
  },
): Promise<Result<OccasionDatesRecord, MarketingFailure>> {
  const open = opened(deps, context);
  if (!open.ok) return open;
  const { accountId, settings } = open.value;
  const occasion = settings.occasions.find((one) => one.key === input.key);
  if (occasion === undefined) return err({ code: 'marketing.not-found' });
  const { year } = input;
  const startsOn = plainDateOf(input.startsOn);
  const endsOn = plainDateOf(input.endsOn);
  const fields: FieldIssue[] = [];
  if (!isOccasionYear(year)) fields.push({ path: 'year', code: 'value' });
  if (startsOn === null) fields.push({ path: 'startsOn', code: 'format' });
  else if (startsOn.year !== year) fields.push({ path: 'startsOn', code: 'other-year' });
  if (endsOn === null) fields.push({ path: 'endsOn', code: 'format' });
  if (startsOn !== null && endsOn !== null) {
    const days = startsOn.until(endsOn, { largestUnit: 'days' }).days + 1;
    if (days < 1) fields.push({ path: 'endsOn', code: 'before-start' });
    else if (days > MAX_OCCASION_DAYS) fields.push({ path: 'endsOn', code: 'too-long' });
  }
  if (fields.length > 0 || !isOccasionYear(year) || startsOn === null || endsOn === null) {
    return invalid(fields);
  }
  const instants = (dates: Pick<OccasionDatesRecord, 'startsOn' | 'endsOn'>) => ({
    startsAt: startOf(dates.startsOn, settings.timeZone),
    endsAt: startOf(dates.endsOn.add({ days: 1 }), settings.timeZone),
  });
  return deps.unitOfWork.run<OccasionDatesRecord, MarketingFailure>(context.market, async () => {
    const before = await deps.occasionDates.find(context.market, occasion.key, year);
    const unchanged = before?.startsOn.equals(startsOn) === true && before.endsOn.equals(endsOn);
    if (before !== null && unchanged) return ok(before);
    const record: OccasionDatesRecord = {
      id: before?.id ?? deps.ids.next<'OccasionDates'>(),
      key: occasion.key,
      year,
      startsOn,
      endsOn,
      confirmedAt: deps.clock.now(),
      confirmedByAccountId: accountId,
    };
    await deps.occasionDates.save(context.market, record);
    await deps.audit.record(
      context,
      OccasionDatesConfirmed.entry(record.id, {
        before: before === null ? { startsAt: null, endsAt: null } : instants(before),
        after: { year, ...instants(record) },
      }),
    );
    return ok(record);
  });
}
