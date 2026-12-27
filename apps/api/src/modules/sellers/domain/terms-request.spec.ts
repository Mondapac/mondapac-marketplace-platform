import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  dueAfter,
  stopsSales,
  termsStepOf,
  type TermsAcceptanceRule,
  type TermsRequest,
  type TermsSituation,
} from './terms-request';

// Asking a seller to accept a new version of the Seller terms (lawyer's answer 10), in two zones.

const at = (iso: string) => Temporal.Instant.from(iso);
const STOP: TermsAcceptanceRule = { whenNew: 'stop-sales', acceptDays: 30, reminderDays: 7 };
const REMIND: TermsAcceptanceRule = { ...STOP, whenNew: 'remind-only' };
const OFF: TermsAcceptanceRule = { ...STOP, whenNew: 'not-asked' };

it('gives full days, to the end of the last one, in the zone of the seller', () => {
  // 1 January, 10 am in Brisbane: the last day is 31 January.
  expect(dueAfter(at('2027-01-01T00:00:00Z'), 30, 'Australia/Brisbane').toString()).toBe(
    '2027-01-31T14:00:00Z',
  );
  // Over the end of daylight saving (4 April 2027): still midnight.
  expect(dueAfter(at('2027-03-20T00:00:00Z'), 30, 'Pacific/Auckland').toString()).toBe(
    '2027-04-19T12:00:00Z',
  );
});

describe.each(['Australia/Brisbane', 'Pacific/Auckland'])('the step for a seller in %s', (zone) => {
  const ASKED = at('2027-01-01T00:00:00Z');
  const open = (change: Partial<TermsRequest> = {}): TermsRequest => ({
    id: 'r1' as Id<'SellerTermsRequest'>,
    sellerId: 's1' as Id<'Seller'>,
    versionNo: 4,
    askedAt: ASKED,
    dueAt: dueAfter(ASKED, 30, zone),
    timeZone: zone,
    stops: true,
    toldAt: ASKED,
    remindedAt: null,
    stoppedNoticeAt: null,
    version: 1,
    ...change,
  });
  const step = (change: Partial<TermsSituation>) =>
    termsStepOf({
      rule: STOP,
      publishedNo: 4,
      accepted: false,
      approved: true,
      open: null,
      timeZone: zone,
      now: ASKED,
      ...change,
    });
  const DUE = open().dueAt;
  const LATER = DUE.add({ hours: 5 });

  it('never stops or reminds a seller that was not told, and asks it again after two days', () => {
    const untold = open({ toldAt: null });
    expect(stopsSales(untold, LATER)).toBe(false);
    expect(step({ open: untold, now: ASKED.add({ hours: 47 }) })).toEqual({ kind: 'none' });
    for (const now of [ASKED.add({ hours: 48 }), LATER]) {
      expect(step({ open: untold, now })).toMatchObject({
        kind: 'ask',
        replaces: untold,
        next: { dueAt: dueAfter(now, 30, zone), toldAt: null, stoppedNoticeAt: null },
      });
    }
  });

  it('asks a seller that did not accept, with all its days', () => {
    expect(step({})).toEqual({
      kind: 'ask',
      replaces: null,
      next: {
        versionNo: 4,
        askedAt: ASKED,
        dueAt: DUE,
        timeZone: zone,
        stops: true,
        toldAt: null,
        remindedAt: null,
        stoppedNoticeAt: null,
        version: 1,
      },
    });
    expect(step({ rule: REMIND })).toMatchObject({ kind: 'ask', next: { stops: false } });
  });

  it.each([
    ['the rule asks nobody', { rule: OFF }],
    ['no terms are published', { publishedNo: null }],
    ['it accepted', { accepted: true }],
    ['it is not approved', { approved: false }],
  ])('asks nothing when %s', (_why, change) => {
    expect(step(change)).toEqual({ kind: 'none' });
  });

  it.each([
    ['the rule asks nobody any more', { rule: OFF }],
    ['the terms were taken off', { publishedNo: null }],
    ['the seller is not approved any more', { approved: false }],
  ])('closes an open request when %s, also an overdue one', (_why, change) => {
    const request = open();
    expect(step({ ...change, open: request })).toEqual({ kind: 'close', request });
    expect(step({ ...change, open: request, now: LATER })).toEqual({ kind: 'close', request });
  });

  it('ends the request of a seller that accepted, whatever the rule says', () => {
    const request = open();
    expect(step({ open: request, accepted: true, rule: OFF, now: LATER })).toEqual({
      kind: 'accepted',
      request,
    });
  });

  it('reminds once, the days before the end that the rule says', () => {
    const remindAt = DUE.toZonedDateTimeISO(zone).subtract({ days: 7 }).toInstant();
    expect(step({ open: open(), now: remindAt.subtract({ seconds: 1 }) })).toEqual({
      kind: 'none',
    });
    const reminded = step({ open: open(), now: remindAt });
    expect(reminded).toMatchObject({
      kind: 'change',
      notice: 'reminder',
      next: { remindedAt: remindAt, version: 2, dueAt: DUE },
    });
    expect(step({ open: open({ remindedAt: remindAt }), now: remindAt })).toEqual({ kind: 'none' });
  });

  it('tells once that the sales have stopped, and never where they do not', () => {
    expect(step({ open: open(), now: DUE })).toMatchObject({
      kind: 'change',
      notice: 'stopped',
      next: { stoppedNoticeAt: DUE },
    });
    expect(step({ open: open({ stoppedNoticeAt: DUE }), now: LATER })).toEqual({ kind: 'none' });
    expect(step({ rule: REMIND, open: open({ stops: false }), now: LATER })).toEqual({
      kind: 'none',
    });
  });

  it('starts the days again for a newer version while the seller still sells', () => {
    const now = DUE.subtract({ hours: 24 });
    const request = open({ remindedAt: ASKED });
    expect(step({ publishedNo: 5, open: request, now })).toMatchObject({
      kind: 'ask',
      replaces: request,
      next: { versionNo: 5, askedAt: now, dueAt: dueAfter(now, 30, zone), remindedAt: null },
    });
  });

  it('keeps a stopped seller stopped when a newer version is published', () => {
    const next = step({ publishedNo: 5, open: open({ stoppedNoticeAt: DUE }), now: LATER });
    expect(next).toMatchObject({
      kind: 'ask',
      next: { versionNo: 5, dueAt: DUE, askedAt: LATER, stops: true, stoppedNoticeAt: LATER },
    });
    if (next.kind !== 'ask') throw new Error('not asked');
    expect(stopsSales(next.next, LATER)).toBe(true);
  });

  it('does not stop a seller that was only reminded: a stricter rule gives it all its days', () => {
    const request = open({ stops: false });
    expect(step({ open: request, now: LATER })).toMatchObject({
      kind: 'ask',
      replaces: request,
      next: { stops: true, dueAt: dueAfter(LATER, 30, zone), stoppedNoticeAt: null },
    });
  });

  it('opens a stopped seller for good when the rule becomes milder, without a word', () => {
    expect(step({ rule: REMIND, open: open(), now: LATER })).toMatchObject({
      kind: 'change',
      notice: null,
      next: { stops: false, version: 2 },
    });
  });

  it('never moves the day a seller was told when the days of the rule change', () => {
    const rule = { ...STOP, acceptDays: 60 };
    expect(step({ rule, open: open(), now: ASKED.add({ hours: 48 }) })).toEqual({ kind: 'none' });
  });
});
