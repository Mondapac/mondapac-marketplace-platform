import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { IconChoiceGrid } from './icon-choice-grid.tsx';

const options = [
  { value: 'none', label: 'None' },
  { value: 'gift', label: 'Gift', glyph: <svg data-glyph="gift" /> },
  { value: 'truck', label: 'Delivery', glyph: <svg data-glyph="truck" /> },
];
const render = (props: Partial<Parameters<typeof IconChoiceGrid>[0]> = {}) =>
  renderToStaticMarkup(
    <IconChoiceGrid
      legend="Icon"
      name="icon"
      value="gift"
      options={options}
      onChange={() => {}}
      {...props}
    />,
  );

describe('IconChoiceGrid', () => {
  it('is a fieldset with a legend and one labelled radio per option', () => {
    const html = render();
    expect(html).toContain('>Icon</legend>');
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html.match(/name="icon"/g)).toHaveLength(3);
    expect(html.match(/<label for=/g)).toHaveLength(3);
  });

  it('draws the shape of an option and none for the plain one', () => {
    expect(render().match(/data-glyph=/g)).toHaveLength(2);
  });

  it('checks the chosen value only and marks its tile beyond colour', () => {
    const html = render();
    expect(html.match(/checked=""/g)).toHaveLength(1);
    expect(html.match(/ring-1/g)).toHaveLength(1);
  });

  it('disables the whole group and ties the help to it', () => {
    const html = render({ disabled: true, help: 'Shown next to the title' });
    expect(html).toContain('<fieldset');
    expect(html).toMatch(/<fieldset[^>]*disabled=""/u);
    const id = /<fieldset[^>]*aria-describedby="([^"]+)"/u.exec(html)?.[1];
    expect(html).toContain(`<p id="${id}"`);
  });

  it('shows an error under the grid, marks the group invalid and can take the focus by name', () => {
    const html = render({ error: 'Choose one.', fieldName: 'icon' });
    expect(html).toContain('Choose one.');
    expect(html).toMatch(/<fieldset[^>]*aria-invalid="true"/u);
    expect(html).toContain('data-field="icon"');
    const id = /<fieldset[^>]*aria-describedby="([^"]+)"/u.exec(html)?.[1] ?? '';
    expect(id).toContain('-error');
  });

  it('draws larger tiles for artwork that needs room', () => {
    expect(render({ large: true })).toContain('h-14 w-14');
    expect(render()).not.toContain('h-14 w-14');
  });

  it('draws tiles as wide as a picture', () => {
    expect(render({ wide: true })).toContain('aspect-[8/3] w-full');
    expect(render()).not.toContain('aspect-[8/3]');
  });
});
