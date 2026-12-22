import {
  applyLayout,
  impliedLayout,
  layoutPublishProblems,
  layoutRulesOf,
  readContent,
  readLayout,
  servedLayout,
  type LayoutRules,
} from './layout';
import { readPlacements, storedPlacements, type Placements } from './placements';
import { templateOf } from './templates';

// Sections and columns (page editor PR 2.1): the layout arranges a version's placements, and the
// placements are derived from it; every placement appears exactly once.

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const home = templateOf('system.home');
const category = templateOf('system.category');
const info = templateOf('system.info');

const placement = (id: string, module: string, config: Record<string, unknown>) => ({
  id,
  module,
  enabled: true,
  config,
  revision: 1,
});
const shelf = (id: string) =>
  placement(id, 'product-shelf', { source: { kind: 'bestsellers' }, limit: 6 });
const banner = (id: string) =>
  placement(id, 'banner', { title: 'Dates', image: { ref: 'dates', alt: 'Dates' } });
const text = (id: string) =>
  placement(id, 'text-block', { blocks: [{ type: 'heading', text: 'Hi' }] });

const homePlacements = (): Placements =>
  readPlacements(home, {
    main: [shelf('s1'), banner('b1'), banner('b2')],
    end: [text('t1')],
  }).placements;
const rulesOf = (template = home, legal = false) => layoutRulesOf(template, legal) as LayoutRules;
const section = (id: number, preset: string, columns: string[][], extra = {}) => ({
  id: uuid(id),
  preset,
  columns: columns.map((modules) => ({ modules })),
  ...extra,
});

describe('page layout', () => {
  it('gives each page its freedom: four columns, one column, narrow text, none', () => {
    expect(rulesOf().maxColumns).toBe(4);
    expect(rulesOf(templateOf('system.product')).maxColumns).toBe(1);
    expect(rulesOf(info, true)).toMatchObject({ maxColumns: 1, widths: ['narrow'] });
    expect(layoutRulesOf(templateOf('system.navigation'), false)).toBeNull();
    // Above the product listing: at most two sections.
    expect(rulesOf(category).maxSectionsBySlot).toEqual({ top: 2 });
  });

  it('implies one section per module, with the placement id as section id', () => {
    const implied = impliedLayout(home, homePlacements());
    expect(implied.main!.map((entry) => entry.id)).toEqual(['s1', 'b1', 'b2']);
    expect(implied.main![0]).toMatchObject({ preset: 'one', width: 'content', shown: true });
  });

  it('derives the placements from the layout, and may move a module to another slot that allows it', () => {
    const applied = applyLayout(home, rulesOf(), homePlacements(), {
      main: [section(1, 'two-thirds-one-third', [['s1'], ['b1']]), section(2, 'one', [['t1']])],
      top: [section(3, 'one', [['b2']])],
      end: [],
    });
    expect(applied.ok).toBe(false);
    // `t1` (text) is not allowed in main; banner b2 may go to top.
    expect(applied.ok ? [] : applied.problems).toEqual([
      { path: 'layout.main[1].columns[0].modules[0]', code: 'not-allowed-in-slot' },
    ]);
    const moved = applyLayout(home, rulesOf(), homePlacements(), {
      main: [section(1, 'two-thirds-one-third', [['s1'], ['b1']])],
      top: [section(3, 'one', [['b2']])],
      end: [section(2, 'thirds', [['t1'], [], []])],
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.placements.top!.map((p) => p.id)).toEqual(['b2']);
    expect(moved.placements.main!.map((p) => p.id)).toEqual(['s1', 'b1']);
  });

  it('checks presets, columns, limits, swipe rows and See all links', () => {
    const check = (layout: unknown, template = home, legal = false) => {
      const applied = applyLayout(template, rulesOf(template, legal), homePlacements(), layout);
      return applied.ok ? [] : applied.problems.map((p) => `${p.path} ${p.code}`);
    };
    const rest = { end: [section(9, 'one', [['t1']])] };
    expect(
      check({
        main: [
          section(1, 'halves', [['s1']]),
          section(2, 'one', [['b1', 'b2', 's1', 'x']], { width: 'narrow' }),
        ],
        ...rest,
      }),
    ).toEqual([
      'layout.main[0].columns columns-mismatch',
      'layout.main[1].columns[0].modules column-full',
      'layout.main[1].columns[0].modules[3] unknown-placement',
    ]);
    // A legal page: narrow, one column only.
    expect(
      check(
        { main: [section(1, 'one', [['s1', 'b1', 'b2']], { width: 'content' })], ...rest },
        home,
        true,
      ),
    ).toEqual(['layout.main[0].width not-offered', 'layout.end[0].width not-offered']);
    expect(
      check({
        main: [
          section(1, 'one', [['s1']], { seeAll: { path: 'https://evil.example' }, title: 'Deals' }),
          section(2, 'halves', [['b1'], ['b2']], { seeAll: { path: '/offers' } }),
        ],
        ...rest,
      }),
    ).toEqual(['layout.main[0].seeAll.path format', 'layout.main[1].title needs-title']);
    expect(
      check({
        main: [
          section(1, 'one', [['s1']], { onPhones: 'swipe' }),
          section(2, 'halves', [['b1'], ['b2']], { onPhones: 'swipe' }),
        ],
        ...rest,
      }),
    ).toEqual(['layout.main[0].onPhones swipe-needs-banners']);
    expect(
      check({
        main: [section(1, 'one', [['s1', 'b1', 'b2']]), section(1, 'one', [[]])],
        ...rest,
      }),
    ).toEqual(['layout.main[1].id duplicate']);
  });

  it('reads a stored layout back checked: unknown and repeated ids out, missing modules appended', () => {
    const placements = homePlacements();
    const layout = readLayout(
      home,
      {
        main: [
          section(1, 'halves', [['s1', 'gone'], ['s1']]),
          { id: 'bad', preset: 'nope', columns: [{ modules: ['b1'] }] },
        ],
      },
      placements,
    )!;
    expect(layout.main!.map((entry) => entry.id)).toEqual([uuid(1), 'b1', 'b2']);
    expect(layout.main![0]!.columns).toEqual([{ modules: ['s1'] }, { modules: [] }]);
    expect(layout.end!.map((entry) => entry.id)).toEqual(['t1']);
  });

  it('serves shown sections and switched-on modules only, and names an empty shown section', () => {
    const stored = {
      placements: storedPlacements({
        ...homePlacements(),
        main: homePlacements().main!.map((p) => (p.id === 'b2' ? { ...p, enabled: false } : p)),
      }),
      layout: {
        main: [
          section(1, 'halves', [['s1'], ['b1']]),
          section(2, 'one', [['b2']]),
          section(3, 'one', [[]], { shown: false }),
        ],
      },
    };
    const content = readContent(home, stored);
    expect([...content.shown!]).toEqual(['s1', 'b1', 'b2', 't1']);
    const served = servedLayout(content.layout!, content.placements);
    expect(served.main!.map((entry) => entry.id)).toEqual([uuid(1), uuid(2)]);
    expect(served.main![1]!.columns).toEqual([{ modules: [] }]);
    expect(layoutPublishProblems(content.layout!, content.placements)).toEqual([
      { path: 'layout.main[1]', code: 'section-empty' },
    ]);
  });
});
