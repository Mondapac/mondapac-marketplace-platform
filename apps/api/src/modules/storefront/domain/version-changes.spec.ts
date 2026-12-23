import { diffVersions, MAX_CHANGE_LINES, type VersionContent } from './version-changes';
import type { Section } from './layout';

// What a version changed compared with the one before it (page editor PR 4.2).

const placement = (id: string, config: Record<string, unknown> = {}, enabled = true) => ({
  id,
  module: 'banner' as const,
  enabled,
  config: config as never,
  revision: 1,
});
const content = (main: ReturnType<typeof placement>[], layout: VersionContent['layout'] = null) =>
  ({ placements: { main }, layout }) satisfies VersionContent;
const section = (id: string, ids: string[], more: Partial<Section> = {}): Section => ({
  id,
  preset: 'one',
  width: 'content',
  background: 'none',
  spacing: 'normal',
  title: null,
  seeAll: null,
  showOn: 'all',
  onPhones: 'stack',
  shown: true,
  columns: [{ modules: ids }],
  ...more,
});

describe('diffVersions', () => {
  it('lists everything as added when there is no earlier version', () => {
    const changes = diffVersions(null, content([placement('a'), placement('b')]), null, null);
    expect(changes.counts.modulesAdded).toBe(2);
    expect(changes.total).toBe(2);
  });

  it('names added, removed, changed and switched modules, with setting names and no values', () => {
    const before = content([placement('a', { title: 'One' }), placement('b'), placement('c')]);
    const after = content([
      placement('a', { title: 'Two', image: 'x' }),
      placement('b', {}, false),
      placement('d'),
    ]);
    const changes = diffVersions(before, after, null, null);
    expect(changes.counts).toMatchObject({
      modulesAdded: 1,
      modulesRemoved: 1,
      modulesChanged: 1,
      modulesSwitched: 1,
      modulesMoved: 0,
    });
    expect(changes.lines.find((line) => line.kind === 'module-changed')!.fields).toEqual([
      'image',
      'title',
    ]);
    expect(JSON.stringify(changes)).not.toContain('Two');
  });

  it('counts one module moved, not everything it passed', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const before = content(ids.map((id) => placement(id)));
    const after = content(['b', 'c', 'd', 'a'].map((id) => placement(id)));
    const changes = diffVersions(before, after, null, null);
    expect(changes.counts.modulesMoved).toBe(1);
    expect(changes.lines).toEqual([expect.objectContaining({ kind: 'module-moved' })]);
    // An insert makes room and moves nothing.
    expect(
      diffVersions(
        before,
        content(['a', 'x', 'b', 'c', 'd'].map((id) => placement(id))),
        null,
        null,
      ).counts.modulesMoved,
    ).toBe(0);
  });

  it('counts sections added, removed and changed only when both versions store a layout', () => {
    const before = content([placement('a'), placement('b')], {
      main: [section('s1', ['a']), section('s2', ['b'])],
    });
    const after = content([placement('a'), placement('c')], {
      main: [section('s1', ['a'], { background: 'tint', title: 'Hi' }), section('s3', ['c'])],
    });
    const changes = diffVersions(before, after, null, null);
    expect(changes.counts).toMatchObject({
      sectionsAdded: 1,
      sectionsRemoved: 1,
      sectionsChanged: 1,
    });
    expect(changes.lines.find((line) => line.kind === 'section-changed')).toMatchObject({
      fields: ['background', 'title'],
      name: 'Hi',
    });
    // The first stored layout of a page is not a section change.
    expect(
      diffVersions(
        content([placement('a')]),
        content([placement('a')], { main: [section('s1', ['a'])] }),
        null,
        null,
      ).counts.sectionsAdded,
    ).toBe(0);
    // A module that moves to another column counts as moved.
    const columns = content([placement('a'), placement('b')], {
      main: [
        section('s1', [], {
          preset: 'halves',
          columns: [{ modules: ['b'] }, { modules: ['a'] }],
        }),
      ],
    });
    const start = content([placement('a'), placement('b')], {
      main: [
        section('s1', [], {
          preset: 'halves',
          columns: [{ modules: ['a'] }, { modules: ['b'] }],
        }),
      ],
    });
    expect(diffVersions(start, columns, null, null).counts.modulesMoved).toBe(2);
  });

  it('names the page settings that differ, and nothing when the version holds none', () => {
    const page = content([placement('a')]);
    expect(
      diffVersions(page, page, { title: 'A', slug: 's' }, { title: 'B', slug: 's' }).lines,
    ).toEqual([expect.objectContaining({ kind: 'settings-changed', fields: ['title'] })]);
    expect(diffVersions(page, page, { title: 'A' }, null).total).toBe(0);
  });

  it('keeps counting past the line cap', () => {
    const many = Array.from({ length: MAX_CHANGE_LINES + 20 }, (_, n) => placement(`m${n}`));
    const changes = diffVersions(null, content(many), null, null);
    expect(changes.lines).toHaveLength(MAX_CHANGE_LINES);
    expect(changes.total).toBe(MAX_CHANGE_LINES + 20);
    expect(changes.counts.modulesAdded).toBe(MAX_CHANGE_LINES + 20);
  });
});
