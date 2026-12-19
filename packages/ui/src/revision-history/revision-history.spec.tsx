import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ChangeGroup, type ChangeGroupLabels } from './change-group.tsx';
import { changesColumns, type ChangesColumnLabels } from './changes-table.tsx';
import { RevisionCard } from './revision-card.tsx';
import type { RevisionChangeView } from './types.ts';

const labels: ChangeGroupLabels = {
  title: (group) => `Group ${group}`,
  field: 'Field',
  before: 'Before',
  after: 'After',
  showAll: (count) => `Show all ${count}`,
  added: 'Added',
  removed: 'Removed',
};

const change = (over: Partial<RevisionChangeView> = {}): RevisionChangeView => ({
  group: 'added',
  label: 'Value added',
  item: 'Australia',
  locale: null,
  before: '—',
  after: 'Australia',
  ...over,
});

const noop = () => undefined;

describe('ChangeGroup', () => {
  it('draws values added as chips, ten at most, then Show all with the real count', () => {
    const many = Array.from({ length: 12 }, (_, i) => change({ item: `Value ${i}` }));
    const html = renderToStaticMarkup(
      <ChangeGroup group="added" count={249} changes={many} labels={labels} onShowAll={noop} />,
    );
    expect(html).toContain('Group added · 249');
    expect((html.match(/<li /g) ?? []).length).toBe(10);
    expect(html).toContain('Value 9');
    expect(html).not.toContain('Value 10');
    expect(html).toContain('Show all 249');
    expect(html).toContain('Added: ');
  });

  it('draws settings as a Field / Before / After table and no Show all when all are shown', () => {
    const html = renderToStaticMarkup(
      <ChangeGroup
        group="settings"
        count={1}
        changes={[
          change({
            group: 'settings',
            label: 'Longest text',
            item: null,
            before: '100',
            after: '200',
          }),
        ]}
        labels={labels}
        onShowAll={noop}
      />,
    );
    expect(html).toContain('role="table"');
    expect(html).toContain('Longest text');
    expect(html).toContain('100');
    expect(html).toContain('200');
    expect(html).not.toContain('Show all');
  });

  it('marks a long before or after text with words as well as signs', () => {
    const html = renderToStaticMarkup(
      <ChangeGroup
        group="changed"
        count={1}
        changes={[change({ group: 'changed', before: 'a'.repeat(80), after: 'b'.repeat(80) })]}
        labels={labels}
        onShowAll={noop}
      />,
    );
    expect(html).toContain('Before: </span>');
    expect(html).toContain('After: </span>');
  });
});

describe('RevisionCard', () => {
  const card = (open: boolean) =>
    renderToStaticMarkup(
      <ul>
        <RevisionCard
          title="Revision 2"
          summary="249 values added"
          meta="Sara · today"
          open={open}
          onToggle={noop}
        >
          <p>Body text</p>
        </RevisionCard>
      </ul>,
    );

  it('is collapsed by default: the header says so and the body is not drawn', () => {
    const html = card(false);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('249 values added');
    expect(html).not.toContain('Body text');
  });

  it('draws the body when open', () => {
    const html = card(true);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Body text');
  });
});

describe('changesColumns', () => {
  const colLabels = {
    revision: 'Revision',
    change: 'Change',
    item: 'Item',
    before: 'Before',
    after: 'After',
    who: 'Changed by',
    when: 'When',
  } as unknown as ChangesColumnLabels;

  it('always keeps Revision, Change and Item, and adds only the optional columns kept', () => {
    expect(changesColumns(colLabels, []).map((column) => column.id)).toEqual([
      'revision',
      'change',
      'item',
    ]);
    expect(changesColumns(colLabels, ['after']).map((column) => column.id)).toEqual([
      'revision',
      'change',
      'item',
      'after',
    ]);
    expect(changesColumns(colLabels).map((column) => column.id)).toEqual([
      'revision',
      'change',
      'item',
      'before',
      'after',
      'who',
      'when',
    ]);
  });
});
