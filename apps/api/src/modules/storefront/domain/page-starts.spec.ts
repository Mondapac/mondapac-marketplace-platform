import { publishProblems } from './placements';
import { layoutPublishProblems, shownPlacementIds } from './layout';
import { ARRANGEMENTS, arrangementContent, copyContent } from './page-starts';
import { templateOf } from './templates';

const counter = () => {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
};

describe('ready arrangements', () => {
  it.each(ARRANGEMENTS.map((entry) => [entry.key, entry] as const))(
    '%s builds, passes the layout check and can be published as it is',
    (_key, arrangement) => {
      const template = templateOf(arrangement.templateKey);
      expect(template.scope).toBe('dynamic');
      const content = arrangementContent(arrangement, { title: 'Eid gifts' }, counter());
      expect(content.layout).not.toBeNull();
      expect(
        publishProblems(
          template,
          content.placements,
          template.linkable[0] ?? null,
          shownPlacementIds(content.layout!),
        ),
      ).toEqual([]);
      expect(layoutPublishProblems(content.layout!, content.placements)).toEqual([]);
      // Every module appears in exactly one column.
      const ids = Object.values(content.layout!).flatMap((sections) =>
        sections.flatMap((section) => section.columns.flatMap((column) => column.modules)),
      );
      const placed = Object.values(content.placements).flatMap((list) =>
        list.map((entry) => entry.id),
      );
      expect([...ids].sort()).toEqual([...placed].sort());
    },
  );

  it('uses the page title and no invented copy', () => {
    const arrangement = ARRANGEMENTS.find((entry) => entry.key === 'information')!;
    const content = arrangementContent(arrangement, { title: 'Delivery help' }, counter());
    expect(JSON.stringify(content.placements)).toContain('Delivery help');
    expect(content.layout!.body![0]!.width).toBe('narrow');
  });

  it('alternates backgrounds from the second section, never beyond the palette', () => {
    const arrangement = ARRANGEMENTS.find((entry) => entry.key === 'sale-campaign')!;
    const content = arrangementContent(arrangement, { title: 'Sale' }, counter());
    expect(content.layout!.main!.map((section) => section.background)).toEqual(['none', 'tint']);
  });
});

describe('copying content', () => {
  it('gives every module and section a new id and restarts revisions', () => {
    const arrangement = ARRANGEMENTS.find((entry) => entry.key === 'season-event')!;
    const template = templateOf(arrangement.templateKey);
    const source = arrangementContent(arrangement, { title: 'Season' }, counter());
    const next = counter();
    for (let i = 0; i < 100; i += 1) next();
    const copy = copyContent(template, source, next);
    const oldIds = new Set([
      ...Object.values(source.placements).flatMap((list) => list.map((entry) => entry.id)),
      ...Object.values(source.layout!).flatMap((list) => list.map((section) => section.id)),
    ]);
    const newIds = [
      ...Object.values(copy.placements).flatMap((list) => list.map((entry) => entry.id)),
      ...Object.values(copy.layout!).flatMap((list) => list.map((section) => section.id)),
    ];
    expect(newIds.length).toBe(oldIds.size);
    expect(newIds.some((id) => oldIds.has(id))).toBe(false);
    expect(
      Object.values(copy.placements)
        .flat()
        .every((entry) => entry.revision === 1),
    ).toBe(true);
    expect(layoutPublishProblems(copy.layout!, copy.placements)).toEqual([]);
  });

  it('keeps a page without a stored layout without one', () => {
    const template = templateOf('campaign-landing');
    const copy = copyContent(
      template,
      { placements: { hero: [], benefits: [], main: [], bottom: [] }, layout: null },
      counter(),
    );
    expect(copy.layout).toBeNull();
  });
});
