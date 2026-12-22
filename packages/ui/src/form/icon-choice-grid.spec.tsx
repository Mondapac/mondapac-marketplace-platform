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
});
