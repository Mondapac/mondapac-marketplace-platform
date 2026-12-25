import { Temporal } from '@mondapac/shared-kernel';
import {
  acceptByOf,
  acceptTargetOf,
  acceptanceClockOf,
  acceptanceRefusalOf,
  addBusinessMinutes,
  collectDeadlineOf,
  earliestScheduledStartOf,
  fastMethodsOpen,
  isWithinBusinessHours,
  readyDeadlineOf,
  type AcceptanceRules,
} from './acceptance';

// The seller's acceptance deadline, fixed at payment (seller accept flow, owner decisions of
// 30 Nov 2026): clock minutes for instant and same-day, business minutes in the seller's zone for
// scheduled and pickup. Two Markets' rules and zones (AU Brisbane, ZZ Tokyo), plus a zone with a
// daylight saving change.

const AU: AcceptanceRules = {
  enabled: true,
  fastMinutes: 30,
  businessMinutes: 120,
  fastTargetMinutes: 10,
  businessTargetMinutes: 60,
  businessHours: { days: [1, 2, 3, 4, 5, 6], open: '09:00', close: '18:00' },
  readyGraceHours: 24,
  reminderMinutes: 10,
  storeHoursEnabled: false,
};
const ZZ: AcceptanceRules = {
  enabled: true,
  fastMinutes: 20,
  businessMinutes: 90,
  fastTargetMinutes: 5,
  businessTargetMinutes: 45,
  businessHours: { days: [1, 2, 3, 4, 5], open: '08:30', close: '17:00' },
  readyGraceHours: 36,
  reminderMinutes: 0,
  storeHoursEnabled: false,
};
const at = (text: string) => Temporal.Instant.from(text);
const local = (text: string, zone: string) =>
  Temporal.PlainDateTime.from(text).toZonedDateTime(zone).toInstant();
const pickup = { deliveryMethod: 'pickup' as const, deliveryWindow: null };

describe('acceptance deadline', () => {
  it('runs on the clock for instant and same-day, on business time for scheduled and pickup', () => {
    expect(acceptanceClockOf('instant')).toBe('clock');
    expect(acceptanceClockOf('same_day')).toBe('clock');
    expect(acceptanceClockOf('scheduled')).toBe('business');
    expect(acceptanceClockOf('pickup')).toBe('business');
  });

  it.each([
    ['AU', AU, 30],
    ['ZZ', ZZ, 20],
  ] as const)('gives an instant order of %s its clock minutes, day or night', (_m, rules, mins) => {
    for (const paid of [at('2026-11-30T03:00:00Z'), at('2026-11-29T15:59:00Z')]) {
      expect(
        acceptByOf(rules, { deliveryMethod: 'instant', deliveryWindow: null }, paid, 'UTC'),
      ).toEqual(paid.add({ minutes: mins }));
      expect(
        acceptByOf(rules, { deliveryMethod: 'same_day', deliveryWindow: null }, paid, 'UTC'),
      ).toEqual(paid.add({ minutes: mins }));
    }
  });

  it('counts a pickup inside the open hours of the seller zone (AU, Brisbane)', () => {
    const zone = 'Australia/Brisbane';
    // Monday 10:00: two hours later, the same day.
    expect(acceptByOf(AU, pickup, local('2026-11-30T10:00', zone), zone)).toEqual(
      local('2026-11-30T12:00', zone),
    );
    // Monday 17:00: one hour today, one tomorrow from opening.
    expect(acceptByOf(AU, pickup, local('2026-11-30T17:00', zone), zone)).toEqual(
      local('2026-12-01T10:00', zone),
    );
    // Monday 22:00 (closed): two hours from Tuesday's opening.
    expect(acceptByOf(AU, pickup, local('2026-11-30T22:00', zone), zone)).toEqual(
      local('2026-12-01T11:00', zone),
    );
    // Monday 07:00 (before opening): from opening.
    expect(acceptByOf(AU, pickup, local('2026-11-30T07:00', zone), zone)).toEqual(
      local('2026-11-30T11:00', zone),
    );
    // Saturday is open in AU; Sunday is not: Saturday 17:30 runs to Monday 10:30.
    expect(acceptByOf(AU, pickup, local('2026-12-05T17:30', zone), zone)).toEqual(
      local('2026-12-07T10:30', zone),
    );
    // Sunday noon: from Monday's opening.
    expect(acceptByOf(AU, pickup, local('2026-12-06T12:00', zone), zone)).toEqual(
      local('2026-12-07T11:00', zone),
    );
  });

  it("uses the seller's own zone, not the Market's (ZZ rules, two zones)", () => {
    const paid = at('2026-12-04T07:00:00Z'); // Friday 16:00 in Tokyo, Friday 17:00 in Brisbane.
    // Tokyo: 60 minutes on Friday (to 17:00), then 30 on Monday from 08:30 (no weekend in ZZ).
    expect(acceptByOf(ZZ, pickup, paid, 'Asia/Tokyo')).toEqual(
      local('2026-12-07T09:00', 'Asia/Tokyo'),
    );
    // Brisbane: Friday 17:00 is past ZZ's close: all 90 minutes on Monday.
    expect(acceptByOf(ZZ, pickup, paid, 'Australia/Brisbane')).toEqual(
      local('2026-12-07T10:00', 'Australia/Brisbane'),
    );
  });

  it('counts the real length of a day saving change inside the open hours', () => {
    const zone = 'Europe/Berlin';
    // Sunday 29 March 2026: clocks go from 02:00 to 03:00. Open 01:00 to 05:00 holds 3 real hours.
    const hours = { days: [7], open: '01:00', close: '05:00' };
    const from = local('2026-03-29T01:00', zone);
    expect(addBusinessMinutes(from, 120, hours, zone)).toEqual(from.add({ hours: 2 }));
    expect(addBusinessMinutes(from, 180, hours, zone)).toEqual(local('2026-03-29T05:00', zone));
    // The fourth hour falls on the next Sunday.
    expect(addBusinessMinutes(from, 240, hours, zone)).toEqual(local('2026-04-05T02:00', zone));
  });

  it('never gives a scheduled order a deadline after its window opens', () => {
    const zone = 'Australia/Brisbane';
    const paid = local('2026-11-30T17:30', zone); // the business deadline is Tuesday 10:30
    const early = { start: local('2026-12-01T09:00', zone) };
    const late = { start: local('2026-12-02T09:00', zone) };
    expect(
      acceptByOf(AU, { deliveryMethod: 'scheduled', deliveryWindow: early }, paid, zone),
    ).toEqual(early.start);
    expect(
      acceptByOf(AU, { deliveryMethod: 'scheduled', deliveryWindow: late }, paid, zone),
    ).toEqual(local('2026-12-01T10:30', zone));
    // A window that has already opened leaves the deadline at the payment time, never before it.
    const opened = { start: paid.subtract({ minutes: 5 }) };
    expect(
      acceptByOf(AU, { deliveryMethod: 'scheduled', deliveryWindow: opened }, paid, zone),
    ).toEqual(paid);
  });

  it('gives no deadline while the step is off, or for hours that cannot be worked out', () => {
    const paid = at('2026-11-30T03:00:00Z');
    expect(acceptByOf({ ...AU, enabled: false }, pickup, paid, 'UTC')).toBeNull();
    expect(
      acceptByOf(
        { ...AU, enabled: false },
        { deliveryMethod: 'instant', deliveryWindow: null },
        paid,
        'UTC',
      ),
    ).toBeNull();
    expect(
      addBusinessMinutes(paid, 60, { days: [], open: '09:00', close: '18:00' }, 'UTC'),
    ).toBeNull();
    expect(
      addBusinessMinutes(paid, 60, { days: [1], open: '18:00', close: '09:00' }, 'UTC'),
    ).toBeNull();
    expect(addBusinessMinutes(paid, -1, AU.businessHours, 'UTC')).toBeNull();
    // Zero minutes inside open hours is the start itself.
    const open = local('2026-11-30T10:00', 'UTC');
    expect(addBusinessMinutes(open, 0, AU.businessHours, 'UTC')).toEqual(open);
  });
});

describe('readyDeadlineOf (phase 2, decision Q4)', () => {
  const accepted = at('2026-11-30T01:00:00Z');
  const order = (over: Partial<Parameters<typeof readyDeadlineOf>[0]> = {}) => ({
    acceptedAt: accepted,
    deliveryMethod: 'instant' as const,
    deliveryWindow: null,
    readyPrepMinutes: 45,
    readyDeadlineAt: null,
    ...over,
  });

  it.each([
    ['AU', AU],
    ['ZZ', ZZ],
  ] as const)('gives the grace of market %s after the ready-by promise', (_code, rules) => {
    const grace = rules.readyGraceHours;
    expect(readyDeadlineOf(order(), grace)).toEqual(accepted.add({ minutes: 45, hours: grace }));
    expect(readyDeadlineOf(order({ readyPrepMinutes: null }), grace)).toEqual(
      accepted.add({ hours: grace }),
    );
    // A scheduled order is promised for its window start, never before the acceptance.
    const start = accepted.add({ hours: 50 });
    expect(
      readyDeadlineOf(order({ deliveryMethod: 'scheduled', deliveryWindow: { start } }), grace),
    ).toEqual(start.add({ hours: grace }));
    expect(
      readyDeadlineOf(
        order({
          deliveryMethod: 'scheduled',
          deliveryWindow: { start: accepted.subtract({ hours: 2 }) },
        }),
        grace,
      ),
    ).toEqual(accepted.add({ hours: grace }));
    // A pickup's window (none) and prep minutes count like an instant order's.
    expect(readyDeadlineOf(order({ deliveryMethod: 'pickup' }), grace)).toEqual(
      accepted.add({ minutes: 45, hours: grace }),
    );
  });

  it('keeps the deadline stored at the acceptance, whatever the grace is now (ADR-0064)', () => {
    const readyDeadlineAt = accepted.add({ hours: 70 });
    for (const grace of [1, 500]) {
      expect(readyDeadlineOf(order({ readyDeadlineAt }), grace)).toEqual(readyDeadlineAt);
    }
  });

  it('has no deadline before the order is accepted', () => {
    expect(readyDeadlineOf(order({ acceptedAt: null }), 24)).toBeNull();
  });
});

describe('acceptTargetOf (seller health, late acceptance)', () => {
  it.each([
    ['AU', AU, 10],
    ['ZZ', ZZ, 5],
  ] as const)('gives an instant order of %s its target clock minutes', (_m, rules, mins) => {
    const paid = at('2026-11-29T15:59:00Z');
    const instant = { deliveryMethod: 'instant' as const, deliveryWindow: null };
    const by = acceptByOf(rules, instant, paid, 'UTC');
    expect(acceptTargetOf(rules, instant, paid, 'UTC', by)).toEqual(paid.add({ minutes: mins }));
  });

  it('counts a pickup target in business time, like its deadline (AU, Brisbane)', () => {
    const zone = 'Australia/Brisbane';
    // Monday 22:00 (closed): an hour from Tuesday's opening; the deadline is 11:00.
    const paid = local('2026-11-30T22:00', zone);
    const by = acceptByOf(AU, pickup, paid, zone);
    expect(acceptTargetOf(AU, pickup, paid, zone, by)).toEqual(local('2026-12-01T10:00', zone));
  });

  it('is never after the deadline, and has none without a deadline', () => {
    const paid = at('2026-11-30T03:00:00Z');
    const instant = { deliveryMethod: 'instant' as const, deliveryWindow: null };
    const longer = { ...AU, fastTargetMinutes: 45 };
    const by = acceptByOf(longer, instant, paid, 'UTC');
    expect(acceptTargetOf(longer, instant, paid, 'UTC', by)).toEqual(by);
    // A scheduled window that opens before the target: the target is the window too.
    const window = { start: paid.add({ minutes: 20 }) };
    const scheduled = { deliveryMethod: 'scheduled' as const, deliveryWindow: window };
    const zone = 'UTC';
    const scheduledBy = acceptByOf(AU, scheduled, paid, zone);
    expect(acceptTargetOf(AU, scheduled, paid, zone, scheduledBy)).toEqual(scheduledBy);
    expect(acceptTargetOf(AU, instant, paid, 'UTC', null)).toBeNull();
  });
});

describe('collectDeadlineOf (phase 2, part B2)', () => {
  const ready = at('2026-11-30T03:00:00Z');
  const pickup = (over: Partial<Parameters<typeof collectDeadlineOf>[0]> = {}) => ({
    deliveryMethod: 'pickup' as const,
    fulfilment: 'to-ship',
    readyAt: ready,
    collectDeadlineAt: null,
    cancelledAt: null,
    ...over,
  });

  it.each([
    ['AU', AU],
    ['ZZ', ZZ],
  ] as const)(
    'gives a ready pickup the grace of market %s after its ready mark',
    (_code, rules) => {
      expect(collectDeadlineOf(pickup(), rules.readyGraceHours)).toEqual(
        ready.add({ hours: rules.readyGraceHours }),
      );
    },
  );

  it('keeps the deadline stored at the ready mark, only while it waits (ADR-0064)', () => {
    const collectDeadlineAt = ready.add({ hours: 70 });
    expect(collectDeadlineOf(pickup({ collectDeadlineAt }), 1)).toEqual(collectDeadlineAt);
    expect(collectDeadlineOf(pickup({ collectDeadlineAt, fulfilment: 'delivered' }), 1)).toBeNull();
  });

  it('has no deadline for anything not waiting for its buyer', () => {
    expect(collectDeadlineOf(pickup({ readyAt: null }), 24)).toBeNull();
    expect(collectDeadlineOf(pickup({ fulfilment: 'delivered' }), 24)).toBeNull();
    expect(collectDeadlineOf(pickup({ cancelledAt: ready }), 24)).toBeNull();
    for (const method of ['instant', 'same_day', 'scheduled'] as const) {
      expect(collectDeadlineOf(pickup({ deliveryMethod: method }), 24)).toBeNull();
    }
  });
});

describe('what checkout may offer while acceptance is Manual (owner decisions of 30 Nov 2026)', () => {
  const brisbane = 'Australia/Brisbane';
  const tokyo = 'Asia/Tokyo';
  const off = { ...AU, enabled: false };

  it.each([
    [
      'AU',
      AU,
      brisbane,
      '2026-11-30T09:00',
      '2026-11-30T17:59',
      '2026-11-30T18:00',
      '2026-12-06T12:00',
    ],
    [
      'ZZ',
      ZZ,
      tokyo,
      '2026-11-30T08:30',
      '2026-11-30T16:59',
      '2026-11-30T17:00',
      '2026-12-05T12:00',
    ],
  ] as const)(
    'opens instant and same day only inside the business hours of %s, in the seller zone',
    (_m, rules, zone, opens, lastMinute, closes, closedDay) => {
      expect(fastMethodsOpen(rules, local(opens, zone), zone)).toBe(true);
      expect(fastMethodsOpen(rules, local(lastMinute, zone), zone)).toBe(true);
      expect(fastMethodsOpen(rules, local(closes, zone), zone)).toBe(false);
      expect(fastMethodsOpen(rules, local('2026-11-30T07:00', zone), zone)).toBe(false);
      expect(fastMethodsOpen(rules, local(closedDay, zone), zone)).toBe(false);
      // The same instant in another zone is judged on that zone's clock.
      expect(isWithinBusinessHours(local(opens, zone), rules.businessHours, 'UTC')).toBe(false);
    },
  );

  it('keeps every choice open while acceptance is Automatic', () => {
    const night = local('2026-11-30T23:00', brisbane);
    expect(fastMethodsOpen(off, night, brisbane)).toBe(true);
    expect(earliestScheduledStartOf(off, night, brisbane)).toBeNull();
    expect(
      acceptanceRefusalOf(
        off,
        { method: 'scheduled', window: { start: local('2026-12-01T09:00', brisbane) } },
        night,
        brisbane,
      ),
    ).toBeNull();
  });

  it('offers a scheduled window only once the whole business acceptance time has passed', () => {
    // Monday 22:00 in Brisbane: two business hours from Tuesday 09:00 end at 11:00.
    const night = local('2026-11-30T22:00', brisbane);
    expect(earliestScheduledStartOf(AU, night, brisbane)).toEqual(
      local('2026-12-01T11:00', brisbane),
    );
    const window = (start: string) => ({
      method: 'scheduled' as const,
      window: { start: local(start, brisbane) },
    });
    expect(acceptanceRefusalOf(AU, window('2026-12-01T09:00'), night, brisbane)).toBe(
      'window-before-acceptance',
    );
    expect(acceptanceRefusalOf(AU, window('2026-12-01T11:00'), night, brisbane)).toBeNull();
    // ZZ: 90 business minutes from Tuesday 08:30 in Tokyo end at 10:00.
    expect(earliestScheduledStartOf(ZZ, local('2026-11-30T22:00', tokyo), tokyo)).toEqual(
      local('2026-12-01T10:00', tokyo),
    );
  });

  it('refuses a fast method outside the hours, and leaves a pickup to its own deadline', () => {
    const night = local('2026-11-30T22:00', brisbane);
    const day = local('2026-11-30T10:00', brisbane);
    for (const method of ['instant', 'same_day'] as const) {
      expect(acceptanceRefusalOf(AU, { method, window: null }, night, brisbane)).toBe(
        'outside-business-hours',
      );
      expect(acceptanceRefusalOf(AU, { method, window: null }, day, brisbane)).toBeNull();
    }
    expect(acceptanceRefusalOf(AU, { method: 'pickup', window: null }, night, brisbane)).toBeNull();
  });

  it('offers nothing it cannot work out: malformed hours close every fast and scheduled choice', () => {
    const broken = { ...AU, businessHours: { days: [], open: '09:00', close: '18:00' } };
    const day = local('2026-11-30T10:00', brisbane);
    expect(fastMethodsOpen(broken, day, brisbane)).toBe(false);
    expect(earliestScheduledStartOf(broken, day, brisbane)).toBeUndefined();
    expect(
      acceptanceRefusalOf(
        broken,
        { method: 'scheduled', window: { start: local('2026-12-03T10:00', brisbane) } },
        day,
        brisbane,
      ),
    ).toBe('window-before-acceptance');
  });
});
