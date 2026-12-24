import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { NOTHING_SPENT } from './budget';
import {
  budgetGrows,
  budgetNeedsProof,
  campaignStateOf,
  lockedFieldIssues,
  parseCampaignTerms,
  type CampaignRecord,
} from './campaign';
import { offerIssues, type OfferFacts } from './readiness';

const at = (text: string) => Temporal.Instant.from(text);
const KEYS = ['ramadan-eid-al-fitr'];
const TERMS = {
  name: '  Ramadan 2027 ',
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  occasion: { key: 'ramadan-eid-al-fitr', year: 2027 },
  startsAt: '2027-02-07T14:00:00Z',
  endsAt: '2027-03-10T14:00:00Z',
  budgetMinor: '200000',
};
const RECORD: CampaignRecord = {
  id: '01990000-0000-7000-8000-000000000001' as Id<'Campaign'>,
  name: 'Ramadan 2027',
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  occasion: null,
  startsAt: at('2027-02-07T14:00:00Z'),
  endsAt: at('2027-03-10T14:00:00Z'),
  budgetMinor: 200000n,
  zones: [],
  status: 'PLANNED',
  currency: 'AUD',
  spend: NOTHING_SPENT,
  version: 1,
  createdByAccountId: '01990000-0000-7000-8000-000000000002' as Id<'Account'>,
  createdAt: at('2026-12-01T00:00:00Z'),
  updatedAt: at('2026-12-01T00:00:00Z'),
};
const fieldsOf = (change: object) => {
  const parsed = parseCampaignTerms({ ...TERMS, ...change }, KEYS);
  return parsed.ok ? [] : parsed.error.map((one) => `${one.path}:${one.code}`);
};

describe('the terms of a campaign', () => {
  it('are read from a body, with a trimmed name and sorted zones', () => {
    expect(parseCampaignTerms(TERMS, KEYS)).toEqual({
      ok: true,
      value: {
        name: 'Ramadan 2027',
        goal: 'REPEAT_ORDERS',
        kind: 'PLATFORM',
        occasion: { key: 'ramadan-eid-al-fitr', year: 2027 },
        startsAt: RECORD.startsAt,
        endsAt: RECORD.endsAt,
        budgetMinor: 200000n,
        zones: [],
      },
    });
    const local = parseCampaignTerms({ ...TERMS, kind: 'LOCAL', zones: ['b', 'a', 'b'] }, KEYS);
    expect(local).toMatchObject({ ok: true, value: { zones: ['a', 'b'] } });
  });

  it.each([
    [{ name: ' ' }, 'name:required'],
    [{ name: 'x'.repeat(121) }, 'name:length'],
    [{ name: 'a\u0007b' }, 'name:format'],
    [{ goal: 'FAME' }, 'goal:value'],
    [{ kind: 'SELLER' }, 'kind:value'],
    [{ occasion: { key: 'unknown', year: 2027 } }, 'occasion.key:value'],
    [{ occasion: { key: KEYS[0], year: 27 } }, 'occasion.year:value'],
    [{ startsAt: 'soon' }, 'startsAt:value'],
    [{ endsAt: TERMS.startsAt }, 'endsAt:before-start'],
    [{ endsAt: '2028-03-10T14:00:00Z' }, 'endsAt:too-long'],
    [{ budgetMinor: undefined }, 'budgetMinor:required'],
    [{ budgetMinor: '0' }, 'budgetMinor:value'],
    [{ budgetMinor: 2000 }, 'budgetMinor:value'],
    [{ kind: 'LOCAL' }, 'zones:required'],
    [{ zones: ['north'] }, 'zones:not-allowed'],
    [{ kind: 'LOCAL', zones: ['no spaces'] }, 'zones.0:value'],
    [{ kind: 'LOCAL', zones: Array.from({ length: 51 }, (_, n) => `z${n}`) }, 'zones:too-many'],
  ])('are refused for %j', (change, issue) => {
    expect(fieldsOf(change)).toEqual([issue]);
  });
});

describe('the state of a campaign', () => {
  it.each([
    ['2027-02-07T13:59:59.999Z', 'SCHEDULED'],
    ['2027-02-07T14:00:00Z', 'RUNNING'],
    ['2027-03-10T13:59:59.999Z', 'RUNNING'],
    ['2027-03-10T14:00:00Z', 'ENDED'],
  ])('at %s is %s, and a draft is always a draft', (now, state) => {
    expect(campaignStateOf(RECORD, at(now))).toBe(state);
    expect(campaignStateOf({ ...RECORD, status: 'DRAFT' }, at(now))).toBe('DRAFT');
  });

  it('locks the kind once planned, the start once started, and an end in the past', () => {
    const before = at('2027-01-01T00:00:00Z');
    const during = at('2027-02-20T00:00:00Z');
    const moved = { ...RECORD, startsAt: at('2027-02-10T00:00:00Z') };
    expect(lockedFieldIssues(RECORD, moved, before)).toEqual([]);
    expect(lockedFieldIssues(RECORD, moved, during)).toEqual([
      { path: 'startsAt', code: 'locked' },
    ]);
    const kind = { ...RECORD, kind: 'CO_FUNDED' as const };
    expect(lockedFieldIssues(RECORD, kind, before)).toEqual([{ path: 'kind', code: 'locked' }]);
    expect(lockedFieldIssues({ ...RECORD, status: 'DRAFT' }, kind, during)).toEqual([]);
    const over = { ...RECORD, endsAt: at('2027-02-19T00:00:00Z') };
    expect(lockedFieldIssues(RECORD, over, during)).toEqual([{ path: 'endsAt', code: 'in-past' }]);
  });
});

it('asks a fresh code above the threshold or without a limit, and only when the budget grows', () => {
  expect([200000n, 200001n, null].map((one) => budgetNeedsProof(one, 200000n))).toEqual([
    false,
    true,
    true,
  ]);
  expect(budgetGrows(100n, 101n)).toBe(true);
  expect(budgetGrows(100n, null)).toBe(true);
  expect(budgetGrows(100n, 100n)).toBe(false);
  expect(budgetGrows(null, 500n)).toBe(false);
});

describe('what is not ready about an offer', () => {
  const READY: OfferFacts = {
    funding: 'PLATFORM',
    status: 'SCHEDULED',
    startsAt: RECORD.startsAt,
    endsAt: null,
    testMode: false,
    joinedSellers: 0,
  };
  it.each<[Partial<OfferFacts>, readonly string[]]>([
    [{}, []],
    [{ status: 'PENDING_APPROVAL' }, ['waiting-approval']],
    [{ status: 'REJECTED' }, ['rejected']],
    [{ status: 'PAUSED', testMode: true }, ['paused', 'test-mode']],
    [{ status: 'BUDGET_USED_UP' }, ['budget-used-up']],
    [{ status: 'ENDED', endsAt: at('2027-01-01T00:00:00Z') }, ['ended', 'outside-dates']],
    [{ startsAt: at('2027-02-08T00:00:00Z') }, ['outside-dates']],
    [{ endsAt: RECORD.endsAt }, []],
    [{ funding: 'CO_FUNDED' }, ['no-sellers']],
    [{ funding: 'CO_FUNDED', joinedSellers: 1 }, []],
  ])('for %j is %j', (change, issues) => {
    expect(offerIssues(RECORD, { ...READY, ...change })).toEqual(issues);
  });

  it('is that it is missing when it cannot be found', () => {
    expect(offerIssues(RECORD, null)).toEqual(['missing']);
  });
});
