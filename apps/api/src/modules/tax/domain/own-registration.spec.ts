import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  changedSpans,
  ownPeriodAt,
  parseOwnRegistration,
  withPeriod,
  type OwnPeriod,
} from './own-registration';

const id = (n: number): Id<'TaxOwnRegistration'> => {
  const parsed = parseId<'TaxOwnRegistration'>(`01990000-0000-7000-8000-00000000000${n}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const at = (day: string) => Temporal.Instant.from(`${day}T00:00:00Z`);
const period = (n: number, registered: boolean, day: string): OwnPeriod => ({
  id: id(n),
  registered,
  startsAt: at(day),
});
const change = (registered: boolean, day: string, replaces: number | null = null) => ({
  ...period(9, registered, day),
  replacesId: replaces === null ? null : id(replaces),
});

const NOT = period(1, false, '2027-01-01');
const YES = period(2, true, '2027-03-01');
const AGAIN_NOT = period(3, false, '2027-06-01');
const CHAIN = [NOT, YES, AGAIN_NOT];

describe('the status of Mondapac at an instant', () => {
  it('is unknown before the first period, and then the period that started last', () => {
    expect(ownPeriodAt([], at('2027-01-01'))).toBeNull();
    expect(ownPeriodAt(CHAIN, at('2027-01-01').subtract({ nanoseconds: 1 }))).toBeNull();
    // A period holds from its first moment on, whatever the order of the list.
    expect(ownPeriodAt([YES, NOT, AGAIN_NOT], at('2027-01-01'))).toBe(NOT);
    expect(ownPeriodAt([YES, NOT], at('2027-03-01').subtract({ nanoseconds: 1 }))).toBe(NOT);
    expect(ownPeriodAt([YES, NOT], at('2027-03-01'))).toBe(YES);
    expect(ownPeriodAt([YES, NOT], at('2029-01-01'))).toBe(YES);
  });
});

describe('a new period', () => {
  it('follows the last one with the other answer', () => {
    expect(withPeriod([], change(false, '2027-01-01'))).toEqual(
      ok([period(9, false, '2027-01-01')]),
    );
    expect(withPeriod([YES, NOT], change(false, '2027-03-02'))).toEqual(
      ok([NOT, YES, period(9, false, '2027-03-02')]),
    );
  });

  it.each([
    ['on the day of the last one', change(false, '2027-03-01'), 'startsOn', 'not-after-previous'],
    ['before the last one', change(false, '2027-02-01'), 'startsOn', 'not-after-previous'],
    ['with the same answer', change(true, '2027-04-01'), 'registered', 'unchanged'],
  ])('is refused %s', (_name, wrong, path, code) => {
    expect(withPeriod([NOT, YES], wrong)).toEqual(err({ path, code }));
  });
});

describe('a correction', () => {
  it('moves the start between the neighbours', () => {
    expect(withPeriod(CHAIN, change(true, '2027-02-01', 2))).toEqual(
      ok([NOT, period(9, true, '2027-02-01'), AGAIN_NOT]),
    );
  });

  it('turns the answer of the only period around', () => {
    expect(withPeriod([NOT], change(true, '2027-01-01', 1))).toEqual(
      ok([period(9, true, '2027-01-01')]),
    );
  });

  it.each([
    ['at the period before', change(true, '2027-01-01', 2), 'startsOn', 'not-after-previous'],
    ['at the period after', change(true, '2027-06-01', 2), 'startsOn', 'not-before-next'],
    ['to the answer beside it', change(false, '2027-02-01', 2), 'registered', 'unchanged'],
    ['to what it is', change(true, '2027-03-01', 2), 'registered', 'unchanged'],
    ['of a period that is not recorded', change(true, '2027-03-01', 7), 'replacesId', 'unknown'],
  ])('is refused %s', (_name, wrong, path, code) => {
    expect(withPeriod(CHAIN, wrong)).toEqual(err({ path, code }));
  });
});

describe('the time a change touches', () => {
  const now = at('2027-05-01');

  it('is from its start to now for a new period that started, and nothing for a later one', () => {
    expect(changedSpans([NOT], [NOT, YES], now)).toEqual([{ from: at('2027-03-01'), to: now }]);
    expect(changedSpans([NOT, YES], CHAIN, now)).toEqual([]);
    expect(changedSpans([], [NOT], now)).toEqual([{ from: at('2027-01-01'), to: now }]);
  });

  it('is between the two starts for a moved start, in both directions', () => {
    const earlier = period(9, true, '2027-02-01');
    const between = [{ from: at('2027-02-01'), to: at('2027-03-01') }];
    expect(changedSpans([NOT, YES], [NOT, earlier], now)).toEqual(between);
    expect(changedSpans([NOT, earlier], [NOT, YES], now)).toEqual(between);
  });

  it('is the whole period for another answer', () => {
    expect(changedSpans([NOT], [{ ...NOT, registered: true }], now)).toEqual([
      { from: at('2027-01-01'), to: now },
    ]);
  });
});

describe('what an admin sends', () => {
  const now = Temporal.Instant.from('2027-01-10T05:00:00Z');
  const parse = (body: unknown, zone = 'Australia/Brisbane') =>
    parseOwnRegistration(body, zone, now);

  it('starts at the first moment of the day in the zone of the Market', () => {
    const body = { registered: true, startsOn: '2027-01-05', replacesId: null };
    const start = (zone: string) => {
      const read = parse(body, zone);
      if (!read.ok) throw new Error(JSON.stringify(read.error));
      return read.value.startsAt.toString();
    };
    expect(start('Australia/Brisbane')).toBe('2027-01-04T14:00:00Z');
    expect(start('Asia/Kathmandu')).toBe('2027-01-04T18:15:00Z');
    expect(parse({ ...body, replacesId: id(1) })).toMatchObject({ value: { replacesId: id(1) } });
  });

  it('may lie in the past or up to a year ahead', () => {
    const issue = (startsOn: unknown) => {
      const read = parse({ registered: false, startsOn });
      return read.ok ? null : read.error;
    };
    expect(issue('2026-07-01')).toBeNull();
    expect(issue('2028-01-01')).toBeNull();
    expect(issue('2028-02-01')).toEqual([{ path: 'startsOn', code: 'range' }]);
    expect(issue('1999-12-01')).toEqual([{ path: 'startsOn', code: 'range' }]);
    expect(issue('2027-02-30')).toEqual([{ path: 'startsOn', code: 'format' }]);
    expect(issue(undefined)).toEqual([{ path: 'startsOn', code: 'format' }]);
  });

  it('is never guessed: every wrong field is named', () => {
    expect(parse({ registered: 'no', startsOn: '', replacesId: 'x' })).toEqual(
      err([
        { path: 'registered', code: 'type' },
        { path: 'startsOn', code: 'format' },
        { path: 'replacesId', code: 'format' },
      ]),
    );
    expect(parse(null)).toMatchObject({ ok: false });
  });
});
