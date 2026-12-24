import type { ServedSection } from './layout';
import { parseModuleConfig, type ModuleKey } from './modules';
import {
  planConfigProblems,
  planPublishProblems,
  planReferenceProblems,
  programIdsOf,
  showsPlans,
  statesPriceOrRate,
  withLivePrograms,
  type PlanProgramChoice,
} from './plan-modules';
import type { ServedSlot, Placement, Placements } from './placements';
import { templateOf } from './templates';

// The four plan modules (membership plan v5.2 section 13): they keep a program id and display
// settings, never a price; what a publish refuses; and what is left when a program is not live.

const uuid = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const CLUB = uuid(1);
const SELLING = uuid(2);
const BRONZE = uuid(11);
const GOLD = uuid(12);
const STARTER = uuid(21);

const codes = (module: ModuleKey, value: unknown) => {
  const result = parseModuleConfig(module, value);
  return result.ok ? [] : result.problems.map((p) => `${p.path}:${p.code}`);
};

const PROGRAMS: readonly PlanProgramChoice[] = [
  {
    id: CLUB,
    name: 'Club',
    audience: 'buyer',
    status: 'off',
    plans: [
      { id: BRONZE, name: 'Bronze', published: true },
      { id: GOLD, name: 'Gold', published: false },
    ],
    benefits: [],
  },
  {
    id: SELLING,
    name: 'Seller plans',
    audience: 'seller',
    status: 'on',
    plans: [{ id: STARTER, name: 'Starter', published: true }],
    benefits: ['assistant.seller'],
  },
];

const placed = (module: ModuleKey, config: Record<string, unknown>, n = 1): Placement => ({
  id: `p-${n}`,
  module,
  enabled: true,
  config,
  revision: 1,
});

describe('the settings of the plan modules', () => {
  it('keeps the program, the choice of plans and the display settings', () => {
    expect(
      parseModuleConfig('plan-cards', {
        title: ' Plans ',
        programId: CLUB,
        planIds: [GOLD, BRONZE],
        featuredPlanId: GOLD,
        benefitCount: 4,
        ctaLabel: 'Join',
      }),
    ).toEqual({
      ok: true,
      config: {
        title: 'Plans',
        programId: CLUB,
        planIds: [GOLD, BRONZE],
        featuredPlanId: GOLD,
        benefitCount: 4,
        ctaLabel: 'Join',
      },
    });
    expect(
      parseModuleConfig('plan-comparison', {
        programId: SELLING,
        rows: ['assistant.seller'],
        show: 'differences',
      }).ok,
    ).toBe(true);
    expect(parseModuleConfig('plan-comparison', {})).toEqual({ ok: true, config: {} });
    expect(parseModuleConfig('my-membership', { signedOutText: 'Sign in' }).ok).toBe(true);
    expect(parseModuleConfig('plan-calculator', { start: 10, max: 10 }).ok).toBe(true);
    // A starting page has no program yet.
    for (const module of ['plan-cards', 'my-membership', 'plan-calculator'] as const) {
      expect(parseModuleConfig(module, {}).ok).toBe(true);
    }
  });

  it.each([
    ['plan-cards', 'price', { amount: '9900', currency: 'AUD' }],
    ['plan-cards', 'benefits', ['x']],
    ['plan-comparison', 'rates', { gold: 15 }],
    ['my-membership', 'price', 99],
    ['plan-calculator', 'commission', 15],
  ] as const)('%s has no place for "%s"', (module, field, value) => {
    expect(codes(module, { [field]: value })).toHaveLength(1);
  });

  it('refuses settings that cannot be drawn', () => {
    expect(codes('plan-cards', { programId: 'club' })).toEqual(['config.programId:format']);
    expect(codes('plan-cards', { planIds: [] })).toHaveLength(1);
    expect(codes('plan-cards', { planIds: [GOLD, GOLD] })).toHaveLength(1);
    expect(codes('plan-cards', { planIds: [BRONZE], featuredPlanId: GOLD })).toEqual([
      'config.featuredPlanId:not-shown',
    ]);
    expect(codes('plan-cards', { benefitCount: 0 })).toHaveLength(1);
    expect(codes('plan-cards', { benefitCount: 13 })).toHaveLength(1);
    expect(codes('plan-comparison', { rows: ['Free delivery'] })).toEqual([
      'config.rows[0]:format',
    ]);
    expect(codes('plan-comparison', { show: 'some' })).toHaveLength(1);
    expect(codes('plan-calculator', { start: 20, max: 10 })).toEqual(['config.start:range']);
    expect(codes('plan-calculator', { max: 0 })).toHaveLength(1);
    expect(codes('plan-calculator', { start: 1.5 })).toHaveLength(1);
  });
});

describe('the program and plans a module names', () => {
  it('takes a program that is off, with its own plans', () => {
    expect(
      planConfigProblems('plan-cards', { programId: CLUB, planIds: [GOLD] }, PROGRAMS),
    ).toEqual([]);
  });

  it('refuses an unknown program, plans of another one, and plans with no program', () => {
    expect(planConfigProblems('plan-cards', { programId: uuid(9) }, PROGRAMS)).toEqual([
      { path: 'config.programId', code: 'not-found' },
    ]);
    expect(
      planConfigProblems('plan-cards', { programId: CLUB, planIds: [STARTER] }, PROGRAMS),
    ).toEqual([{ path: 'config.planIds', code: 'not-found' }]);
    expect(planConfigProblems('plan-cards', { planIds: [GOLD] }, PROGRAMS)).toEqual([
      { path: 'config.programId', code: 'required' },
    ]);
  });

  it('keeps My membership for buyer programs', () => {
    expect(planConfigProblems('my-membership', { programId: CLUB }, PROGRAMS)).toEqual([]);
    expect(planConfigProblems('my-membership', { programId: SELLING }, PROGRAMS)).toEqual([
      { path: 'config.programId', code: 'needs-buyer-program' },
    ]);
  });

  it('needs a program to publish, only for modules that are shown', () => {
    const placements: Placements = {
      main: [
        placed('plan-cards', {}, 1),
        placed('plan-comparison', { programId: uuid(9) }, 2),
        { ...placed('plan-calculator', {}, 3), enabled: false },
        placed('faq', {}, 4),
      ],
    };
    expect(planPublishProblems(placements)).toEqual([
      { path: 'slots.main[0]', code: 'needs-program' },
    ]);
    expect(planPublishProblems(placements, new Set(['p-2']))).toEqual([]);
    expect(planReferenceProblems(placements, PROGRAMS)).toEqual([
      { path: 'slots.main[1].programId', code: 'not-found' },
    ]);
  });

  it('reads at most four programs a page', () => {
    const modules = [1, 2, 3, 4, 5].map((n) => placed('plan-cards', { programId: uuid(n) }, n));
    expect(planPublishProblems({ main: modules })).toEqual([
      { path: 'slots.main[4]', code: 'too-many-programs' },
    ]);
    expect(programIdsOf([{ modules }])).toHaveLength(4);
  });
});

describe('a page whose program is not live', () => {
  const slots: readonly ServedSlot[] = [
    {
      key: 'main',
      kind: 'modules',
      width: 'full',
      modules: [
        { id: 'a', module: 'plan-cards', config: { programId: CLUB } },
        { id: 'b', module: 'plan-comparison', config: { programId: SELLING } },
        { id: 'c', module: 'faq', config: {} },
      ],
    },
  ];
  const section = (id: string, ...columns: string[][]) =>
    ({ id, columns: columns.map((modules) => ({ modules })) }) as unknown as ServedSection;
  const layout = { main: [section('s1', ['a']), section('s2', ['b', 'a'], ['c'])] };

  it('loses that program’s modules, and a section left empty', () => {
    const page = withLivePrograms({ slots, layout }, new Set([SELLING]));
    expect(page.slots[0]!.modules.map((entry) => entry.id)).toEqual(['b', 'c']);
    expect(page.layout?.main).toEqual([section('s2', ['b'], ['c'])]);
  });

  it('is untouched when every program is live', () => {
    const page = { slots, layout: null };
    expect(withLivePrograms(page, new Set([CLUB, SELLING]))).toBe(page);
  });
});

describe('a price or a percentage in free text', () => {
  it.each([
    'Gold Pass is A$99 a year',
    'Only 39 dollars',
    '15% commission',
    '16.5 percent',
    'AUD 99',
    '99 AUD',
    '€ 5',
    '۱۵٪ کارمزد',
    '۹۹ دلار',
    '٣ ﷼',
  ])('finds one in "%s"', (text) => {
    expect(statesPriceOrRate(text)).toBe(true);
  });

  it.each([
    'Compare all 3 plans',
    'Up to 20 team members',
    'Try 2 weeks',
    'Reach the next level in 90 days',
    'Shop more, pay less for delivery',
    'Dollar store',
  ])('finds none in "%s"', (text) => {
    expect(statesPriceOrRate(text)).toBe(false);
  });

  it('matters on the plan pages and on any page with a plan module', () => {
    expect(showsPlans('system.membership', {})).toBe(true);
    expect(showsPlans('campaign-landing', { main: [placed('plan-cards', {})] })).toBe(true);
    expect(showsPlans('campaign-landing', { main: [placed('faq', {})] })).toBe(false);
  });
});

describe('where the plan modules may stand', () => {
  it('is the plan pages and campaign landing pages', () => {
    for (const key of ['system.membership', 'campaign-landing']) {
      const main = templateOf(key).slots.find((slot) => slot.key === 'main')!;
      expect(main.modules).toEqual(
        expect.arrayContaining([
          'plan-cards',
          'plan-comparison',
          'my-membership',
          'plan-calculator',
        ]),
      );
    }
    expect(templateOf('system.home').slots.flatMap((slot) => slot.modules)).not.toContain(
      'plan-cards',
    );
  });
});
