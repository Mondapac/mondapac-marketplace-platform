import { Temporal } from '@mondapac/shared-kernel';
import { contentIssues, unknownZones, type ContentFacts } from './content';

const at = (day: string) => Temporal.Instant.from(`${day}T00:00:00Z`);
const CAMPAIGN = {
  kind: 'PLATFORM' as const,
  zones: [] as string[],
  startsAt: at('2027-02-08'),
  endsAt: at('2027-03-10'),
};
const LIVE: ContentFacts = {
  status: 'live',
  startsAt: null,
  endsAt: null,
  placed: true,
  areas: null,
};

describe('contentIssues', () => {
  it.each<[string, Partial<ContentFacts>, readonly string[]]>([
    ['live without dates', {}, []],
    [
      'its own dates cover the campaign',
      { startsAt: at('2027-02-08'), endsAt: at('2027-03-10') },
      [],
    ],
    ['starts late', { status: 'scheduled', startsAt: at('2027-02-09') }, ['outside-dates']],
    ['ends early', { endsAt: at('2027-03-09') }, ['outside-dates']],
    [
      'a draft that no page shows',
      { status: 'draft', placed: false },
      ['not-published', 'not-on-page'],
    ],
    ['waiting', { status: 'pending' }, ['waiting-approval']],
    ['paused', { status: 'paused' }, ['paused']],
    ['ended is said once', { status: 'ended', endsAt: at('2027-01-01') }, ['ended']],
    ['archived is all there is to say', { status: 'archived', placed: false }, ['archived']],
  ])('%s', (_name, change, expected) => {
    expect(contentIssues(CAMPAIGN, { ...LIVE, ...change })).toEqual(expected);
  });

  it('says a piece that is gone', () => {
    expect(contentIssues(CAMPAIGN, null)).toEqual(['missing']);
  });

  it('asks a popup of a local campaign to stay within its zones, and no other kind', () => {
    const local = { ...CAMPAIGN, kind: 'LOCAL' as const, zones: ['north', 'south'] };
    const issues = (areas: readonly string[] | null) => contentIssues(local, { ...LIVE, areas });
    expect(issues(['north'])).toEqual([]);
    expect(issues([])).toEqual(['outside-zones']);
    expect(issues(['north', 'west'])).toEqual(['outside-zones']);
    expect(issues(null)).toEqual([]);
    expect(contentIssues(CAMPAIGN, { ...LIVE, areas: [] })).toEqual([]);
  });
});

it('names each unknown zone on its own field, but not one the campaign holds already', () => {
  const known = new Set(['a', 'b']);
  expect(unknownZones(['a', 'x', 'y'], known, ['x'])).toEqual([
    { path: 'zones.2', code: 'not-found' },
  ]);
});
