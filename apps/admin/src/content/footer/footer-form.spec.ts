import { describe, expect, it } from 'vitest';
import {
  externalHost,
  freshId,
  mapProblems,
  moved,
  sameDocument,
  validate,
  type FooterDocument,
} from './footer-form.ts';
import { documentOf, viewOf } from './test-data.ts';

const limits = viewOf().choices.limits;
const edit = (change: (document: FooterDocument) => FooterDocument) => change(documentOf());

describe('footer form checks', () => {
  it('passes the built-in shape', () => {
    expect(validate(documentOf(), limits)).toEqual({});
  });

  it('names the field by the API path', () => {
    const bad = edit((d) => ({
      ...d,
      about: { text: '   ' },
      trustBar: { ...d.trustBar, items: [{ ...d.trustBar.items[0]!, shortTitle: 'x'.repeat(23) }] },
      columns: [
        {
          ...d.columns[0]!,
          links: [
            { ...d.columns[0]!.links[0]!, label: 'a<b' },
            { ...d.columns[0]!.links[1]!, target: { kind: 'path', path: 'offers' } },
          ],
        },
        d.columns[1]!,
      ],
    }));
    expect(validate(bad, limits)).toEqual({
      'about.text': 'required',
      'trustBar.items[0].shortTitle': 'too-long',
      'columns[0].links[0].label': 'markup',
      'columns[0].links[1].target': 'format',
    });
  });

  it('accepts https links without a port and refuses the rest', () => {
    const external = (url: string) =>
      validate(
        edit((d) => ({
          ...d,
          columns: [
            {
              ...d.columns[0]!,
              links: [{ id: 'x', label: 'X', target: { kind: 'external', url }, shown: true }],
            },
            d.columns[1]!,
          ],
        })),
        limits,
      )['columns[0].links[0].target'];
    expect(external('https://example.com/a')).toBeUndefined();
    expect(external('http://example.com')).toBe('format');
    expect(external('https://user@example.com')).toBe('format');
    expect(external('https://example.com:8443/')).toBe('format');
    expect(external('')).toBe('required');
  });

  it('reads the API refusals, an unknown code as invalid', () => {
    expect(
      mapProblems([
        { path: 'about.text', code: 'length' },
        { path: 'columns[0].id', code: 'something-new' },
      ]),
    ).toEqual({ 'about.text': 'too-long', 'columns[0].id': 'invalid' });
  });
});

describe('footer form editing', () => {
  it('compares documents by value', () => {
    expect(sameDocument(documentOf(), documentOf())).toBe(true);
    expect(
      sameDocument(
        documentOf(),
        edit((d) => ({ ...d, about: { text: 'x' } })),
      ),
    ).toBe(false);
  });

  it('moves a row within its list and keeps the ends', () => {
    expect(moved([1, 2, 3], 0, 1)).toEqual([2, 1, 3]);
    expect(moved([1, 2, 3], 0, -1)).toEqual([1, 2, 3]);
    expect(moved([1, 2, 3], 2, 1)).toEqual([1, 2, 3]);
  });

  it('makes ids no part of the document uses', () => {
    expect(freshId(documentOf(), 'link')).toBe('link-1');
    const taken = edit((d) => ({
      ...d,
      columns: [{ ...d.columns[0]!, id: 'column-1' }, d.columns[1]!],
    }));
    expect(freshId(taken, 'column')).toBe('column-2');
  });

  it('shows the host of an https link and nothing for other text', () => {
    expect(externalHost('https://Example.com/a')).toBe('example.com');
    expect(externalHost('https://xn--pple-43d.com/')).toBe('xn--pple-43d.com');
    expect(externalHost('javascript:alert(1)')).toBeNull();
    expect(externalHost('nope')).toBeNull();
  });
});
