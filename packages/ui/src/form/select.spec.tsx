import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Select } from './select.tsx';

describe('Select', () => {
  it('keeps a hidden label for screen readers', () => {
    const html = renderToStaticMarkup(
      <Select label="Use Total as" hideLabel id="role" options={[{ value: 'a', label: 'A' }]} />,
    );
    expect(html).toContain('class="sr-only">Use Total as</label>');
  });

  it('draws plain options as they are', () => {
    const html = renderToStaticMarkup(
      <Select
        label="Colour"
        options={[
          { value: 'r', label: 'Red' },
          { value: 'g', label: 'Green', disabled: true },
        ]}
      />,
    );
    expect(html).not.toContain('<optgroup');
    expect(html).toContain('<option value="r">Red</option>');
    expect(html).toContain('disabled=""');
  });

  it('puts options of one group together under its label, at the place of its first option', () => {
    const html = renderToStaticMarkup(
      <Select
        label="Source"
        options={[
          { value: 'a', label: 'A' },
          { value: 'x', label: 'X', group: 'Related' },
          { value: 'b', label: 'B' },
          { value: 'y', label: 'Y', group: 'Related' },
        ]}
      />,
    );
    expect(html.match(/<optgroup/g)).toHaveLength(1);
    expect(html).toContain('<optgroup label="Related">');
    expect(html.indexOf('>A<')).toBeLessThan(html.indexOf('optgroup'));
    expect(html.indexOf('>B<')).toBeGreaterThan(html.indexOf('optgroup'));
    const group = html.slice(html.indexOf('<optgroup'), html.indexOf('</optgroup>'));
    expect(group).toContain('>X<');
    expect(group).toContain('>Y<');
    expect(group).not.toContain('>B<');
  });
});
