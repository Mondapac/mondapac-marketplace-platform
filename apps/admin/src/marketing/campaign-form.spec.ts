import { describe, expect, it } from 'vitest';
import {
  asksCode,
  campaignFormOf,
  campaignProblems,
  campaignProblemsFromApi,
  campaignRequest,
  duplicateCampaign,
  emptyCampaign,
  fromOccasion,
  type CampaignForm,
} from './campaign-form.ts';
import type { CampaignDetail, CampaignOptions } from './types.ts';

const AU: CampaignOptions = {
  currency: 'AUD',
  timeZone: 'Australia/Brisbane',
  budgetStepUpMinor: '200000',
  earlierOccasions: [],
  occasions: [
    {
      key: 'ramadan',
      name: 'Ramadan',
      when: 'Moves each year',
      categories: ['Dates'],
      leadWeeks: 4,
      suggestedText: 'Ready for Ramadan',
    },
  ],
};
/** The synthetic second Market: another zone and a currency with no minor digits. */
const ZZ: CampaignOptions = {
  ...AU,
  currency: 'JPY',
  timeZone: 'Asia/Tokyo',
  budgetStepUpMinor: '300000',
};
const NOW = '2026-12-31T20:00:00Z';
const filled = (options: CampaignOptions, patch: Partial<CampaignForm> = {}): CampaignForm => ({
  ...emptyCampaign(options, NOW),
  name: ' Ramadan 2027 ',
  startsAt: '2027-02-08T00:00',
  endsAt: '2027-03-10T00:00',
  budget: '1500',
  ...patch,
});
const saved = (patch: Partial<CampaignDetail> = {}): CampaignDetail => ({
  id: 'c1',
  name: 'Ramadan 2027',
  goal: 'REPEAT_ORDERS',
  kind: 'PLATFORM',
  occasion: { key: 'ramadan', year: 2027 },
  occasionName: 'Ramadan',
  content: { notReady: 0, byCampaignDates: false, items: [] },
  state: 'SCHEDULED',
  startsAt: '2027-02-07T14:00:30Z',
  endsAt: '2027-03-09T14:00:00Z',
  budgetMinor: '150000',
  spentMinor: '0',
  budgetLevel: 'OK',
  spentCheckedAt: null,
  currency: 'AUD',
  zones: [],
  version: 3,
  createdAt: NOW,
  updatedAt: NOW,
  offers: { state: 'read', count: 0, notReady: 0, items: [] },
  ...patch,
});

describe('the campaign form', () => {
  it('starts in the year of the Market, not of UTC', () => {
    expect(emptyCampaign(AU, NOW).year).toBe('2027');
    expect(emptyCampaign({ ...AU, timeZone: 'UTC' }, NOW).year).toBe('2026');
  });

  it.each([
    [AU, '2027-02-07T14:00:00.000Z', '150000'],
    [ZZ, '2027-02-07T15:00:00.000Z', '1500'],
  ])('sends times and money of the Market', (options, startsAt, budgetMinor) => {
    const form = filled(options);
    expect(campaignProblems(form, options)).toEqual({});
    const body = campaignRequest(form, options, null);
    expect(new Date(String(body.startsAt)).toISOString()).toBe(startsAt);
    expect(body).toMatchObject({ name: 'Ramadan 2027', occasion: null, budgetMinor, zones: [] });
  });

  it('says what is missing or wrong, by field', () => {
    expect(campaignProblems(emptyCampaign(AU, NOW), AU)).toEqual({
      name: 'required',
      budget: 'required',
      startsAt: 'required',
      endsAt: 'required',
    });
    expect(
      campaignProblems(
        filled(AU, { kind: 'LOCAL', occasion: 'ramadan', year: '27', budget: 'ten' }),
        AU,
      ),
    ).toEqual({ zones: 'zones', year: 'year', budget: 'amount' });
    expect(campaignProblems(filled(AU, { endsAt: '2027-02-08T00:00' }), AU).endsAt).toBe(
      'before-start',
    );
    expect(campaignProblems(filled(AU, { endsAt: '2028-03-10T00:00' }), AU).endsAt).toBe(
      'too-long-time',
    );
    expect(campaignProblems(filled(AU, { limited: false, budget: '' }), AU)).toEqual({});
  });

  it('sends zones only for a local campaign, and null for no limit', () => {
    const form = filled(AU, { zones: ['brisbane-south'], limited: false });
    expect(campaignRequest(form, AU, null)).toMatchObject({ zones: [], budgetMinor: null });
    expect(campaignRequest({ ...form, kind: 'LOCAL' }, AU, null).zones).toEqual(['brisbane-south']);
  });

  it('takes confirmed days of an occasion as whole days, and never invents a date', () => {
    const occasion = { key: 'ramadan', name: 'Ramadan', year: 2027 };
    expect(
      fromOccasion(AU, { ...occasion, startsOn: '2027-02-08', endsOn: '2027-03-09' }, NOW),
    ).toMatchObject({
      name: 'Ramadan 2027',
      occasion: 'ramadan',
      year: '2027',
      startsAt: '2027-02-08T00:00',
      endsAt: '2027-03-10T00:00',
    });
    expect(fromOccasion(AU, { ...occasion, startsOn: null, endsOn: null }, NOW)).toMatchObject({
      startsAt: '',
      endsAt: '',
    });
  });

  it('sends a time that was not touched back as it is stored', () => {
    const one = saved();
    const form = campaignFormOf(one, AU);
    expect(form).toMatchObject({ startsAt: '2027-02-08T00:00', budget: '1500.00' });
    expect(campaignRequest(form, AU, one)).toMatchObject({
      startsAt: one.startsAt,
      endsAt: one.endsAt,
      budgetMinor: '150000',
      occasion: { key: 'ramadan', year: 2027 },
    });
  });

  it('copies the plan without its time, and without an occasion the Market no longer has', () => {
    expect(duplicateCampaign(saved(), AU, NOW, 'Copy of Ramadan 2027')).toMatchObject({
      name: 'Copy of Ramadan 2027',
      goal: 'REPEAT_ORDERS',
      occasion: 'ramadan',
      startsAt: '',
      endsAt: '',
      budget: '1500.00',
    });
    expect(duplicateCampaign(saved(), { ...AU, occasions: [] }, NOW, 'Copy').occasion).toBe('');
  });

  it('asks a code only when a planned campaign gets a larger budget above the limit', () => {
    const more = { budget: '2500' };
    expect(asksCode(filled(AU, more), AU, saved())).toBe(true);
    expect(asksCode(filled(AU, { limited: false }), AU, saved())).toBe(true);
    expect(asksCode(filled(AU, { budget: '1900' }), AU, saved())).toBe(false);
    expect(asksCode(filled(AU, more), AU, saved({ budgetMinor: '300000' }))).toBe(false);
    expect(asksCode(filled(AU, { limited: false }), AU, saved({ budgetMinor: null }))).toBe(false);
    expect(asksCode(filled(AU, more), AU, saved({ state: 'DRAFT' }))).toBe(false);
    expect(asksCode(filled(AU, more), AU, null)).toBe(false);
  });

  it('puts the answers of the API at their fields', () => {
    expect(
      campaignProblemsFromApi([
        { path: 'startsAt', code: 'locked' },
        { path: 'endsAt', code: 'in-past' },
        { path: 'occasion.year', code: 'range' },
        { path: 'zones.1', code: 'not-found' },
      ]),
    ).toEqual({
      problems: { startsAt: 'locked', endsAt: 'in-past', year: 'value', zones: 'zones-gone' },
      unplaced: false,
    });
    expect(campaignProblemsFromApi([{ path: 'goal', code: 'value' }]).unplaced).toBe(true);
  });
});
