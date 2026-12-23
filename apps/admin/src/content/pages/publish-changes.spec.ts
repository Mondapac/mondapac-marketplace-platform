import { describe, expect, it } from 'vitest';
import type { PageDetail, Placement } from './page-types.ts';
import { publishChangesOf } from './publish-changes.ts';
import { SEC_A, SEC_B, SEC_HERO, layoutPage, page, placement } from './test-data.ts';

const at = (id: string, module = 'banner', config: Record<string, unknown> = {}, enabled = true) =>
  placement({ id, module, config, enabled });

const compare = (
  before: Record<string, readonly Placement[]>,
  after: Record<string, readonly Placement[]>,
  over: Partial<PageDetail> = {},
) => {
  const base = page(over);
  return publishChangesOf({
    ...base,
    draft: { ...base.draft, placements: after },
    published: { versionNo: 2, placements: before },
  });
};
const kinds = (changes: ReturnType<typeof compare>) =>
  changes.modules.map((change) => `${change.kind}:${change.placement.id}`);

describe('what a publish changes for buyers', () => {
  it('says a page that was never published is new, every module added', () => {
    const changes = publishChangesOf(page());
    expect(changes.firstPublish).toBe(true);
    expect(changes.modules.every((change) => change.kind === 'added')).toBe(true);
    expect(changes.modules).toHaveLength(3);
  });

  it('lists added and removed modules by slot, in the page order', () => {
    const changes = compare(
      { main: [at('a'), at('b')], hero: [at('h')] },
      { hero: [at('h')], main: [at('a'), at('c')] },
    );
    expect(changes.firstPublish).toBe(false);
    expect(kinds(changes)).toEqual(['added:c', 'removed:b']);
  });

  it('names only the module that moved, not the ones that shifted around it', () => {
    const changes = compare(
      { main: [at('a'), at('b'), at('c'), at('d')] },
      { main: [at('b'), at('c'), at('d'), at('a')] },
    );
    expect(kinds(changes)).toEqual(['moved:a']);
    expect(changes.modules[0]!.position).toBe(4);
  });

  it('names the settings that changed, ignoring key order, and a module shown or hidden', () => {
    const changes = compare(
      { main: [at('a', 'banner', { title: 'Old', image: { ref: 'x', alt: 'y' } }), at('b')] },
      {
        main: [
          at('a', 'banner', { image: { alt: 'y', ref: 'x' }, title: 'New', href: '/offers' }),
          at('b', 'banner', {}, false),
        ],
      },
    );
    expect(kinds(changes)).toEqual(['changed:a', 'hidden:b']);
    expect(changes.modules[0]!.fields).toEqual(['title', 'href']);
  });

  it('says nothing when the draft is the published version', () => {
    const same = { main: [at('a', 'banner', { title: 'Same' })] };
    expect(compare(same, same).modules).toEqual([]);
  });

  it('lists the page settings a publish puts live', () => {
    const base = page();
    const changes = publishChangesOf({
      ...base,
      published: { versionNo: 2, placements: base.draft.placements },
      draft: {
        ...base.draft,
        settings: {
          title: 'Eid specials',
          slug: 'ramadan',
          seo: base.seo,
          endsAt: '2027-01-01T00:00:00Z',
        },
      },
    });
    expect(changes.modules).toEqual([]);
    expect(changes.settings).toEqual(['title', 'endsAt']);
  });

  describe('sections and columns (page editor 2.1)', () => {
    const laid = layoutPage();
    const draftLayout = laid.draft.layout!;
    const withPublished = (layout: typeof draftLayout | null) =>
      publishChangesOf({
        ...laid,
        published: { versionNo: 3, placements: laid.draft.placements, layout },
      });
    const sectionKinds = (changes: ReturnType<typeof publishChangesOf>) =>
      changes.sections.map((change) => `${change.kind}:${change.section.id}`);

    it('says nothing when the layout is the published one', () => {
      const changes = withPublished(draftLayout);
      expect(changes.sections).toEqual([]);
      expect(changes.modules).toEqual([]);
    });

    it('names a section added, removed, moved, hidden and its changed settings', () => {
      const [a, b] = draftLayout.main!;
      const published = {
        ...draftLayout,
        main: [
          { ...b!, shown: false },
          { ...a!, background: 'tint' as const, columns: [{ modules: [] }, { modules: [] }] },
          { ...a!, id: 'gone' },
        ],
      };
      const changes = withPublished(published);
      expect(sectionKinds(changes)).toEqual([
        `moved:${SEC_A}`,
        `changed:${SEC_A}`,
        `shown:${SEC_B}`,
        'removed:gone',
      ]);
      expect(changes.sections[1]!.fields).toEqual(['background', 'modules']);
      expect(changes.sections[3]!.position).toBe(3);
    });

    it('reads a version without a layout as one plain section per module', () => {
      const changes = withPublished(null);
      // Hero and the second main section look as before; the two-column section is new.
      expect(sectionKinds(changes)).toEqual([`added:${SEC_A}`]);
      expect(changes.sections.some((change) => change.section.id === SEC_HERO)).toBe(false);
    });

    it('leaves an implied layout and a first publish to the module lines', () => {
      expect(
        publishChangesOf({
          ...laid,
          draft: { ...laid.draft, layoutStored: false },
          published: { versionNo: 3, placements: {}, layout: null },
        }).sections,
      ).toEqual([]);
      expect(publishChangesOf(laid).sections).toEqual([]);
    });

    it('lists the sections a draft without a layout takes away from the published one', () => {
      // A version from before sections was restored: the published layout goes, but only the
      // sections that do not already look like one plain module change for buyers.
      const changes = publishChangesOf({
        ...laid,
        draft: { ...laid.draft, layout: null, layoutStored: false },
        published: { versionNo: 3, placements: laid.draft.placements, layout: draftLayout },
      });
      expect(sectionKinds(changes)).toEqual([`removed:${SEC_A}`]);
      expect(changes.sections[0]!.position).toBe(1);
    });
  });
});
