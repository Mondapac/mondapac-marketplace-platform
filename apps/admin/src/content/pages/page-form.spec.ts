import { describe, expect, it } from 'vitest';
import {
  EMPTY_FORM,
  RESERVED_SLUGS,
  mapProblems,
  requestOf,
  slugOf,
  validate,
} from './page-form.ts';

const ok = {
  ...EMPTY_FORM,
  start: 'blank',
  template: 'info-page' as const,
  title: 'Eid hours',
  slug: 'eid-hours',
};

describe('slugOf', () => {
  it('makes lower-case hyphenated words from a title', () => {
    expect(slugOf('Ramadan Specials 2026!')).toBe('ramadan-specials-2026');
    expect(slugOf('  Café  & Bakery ')).toBe('cafe-bakery');
  });

  it('stops at 80 characters without a trailing hyphen', () => {
    const slug = slugOf(`${'a'.repeat(79)} b`);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith('-')).toBe(false);
  });

  it('is empty for a title with no letters or digits', () => {
    expect(slugOf('!!!')).toBe('');
  });
});

describe('validate', () => {
  it('accepts a complete form', () => {
    expect(validate(ok)).toEqual({});
  });

  it('asks where the page starts, a title and an address', () => {
    expect(validate(EMPTY_FORM)).toEqual({
      start: 'required',
      title: 'required',
      slug: 'required',
    });
  });

  it('asks for a template only when the page starts blank, and for the page to copy', () => {
    expect(validate({ ...ok, template: '' }).template).toBe('required');
    expect(validate({ ...ok, start: 'arrangement:sale-campaign', template: '' })).toEqual({});
    expect(validate({ ...ok, start: 'saved:abc', template: '' })).toEqual({});
    expect(validate({ ...ok, start: 'copy', template: '' }).copyOf).toBe('required');
    expect(validate({ ...ok, start: 'copy', copyOf: 'p1', template: '' })).toEqual({});
  });

  it('refuses a title over 120 characters', () => {
    expect(validate({ ...ok, title: 'x'.repeat(121) }).title).toBe('too-long');
  });

  it('refuses a badly formed slug, and reserved words', () => {
    expect(validate({ ...ok, slug: 'Eid Hours' }).slug).toBe('format');
    expect(validate({ ...ok, slug: 'a--b' }).slug).toBe('format');
    expect(validate({ ...ok, slug: 'a'.repeat(81) }).slug).toBe('format');
    for (const word of ['cart', 'home', 'navigation', 'l', 'new', 'terms', 'help-returns']) {
      expect(RESERVED_SLUGS.has(word)).toBe(true);
      expect(validate({ ...ok, slug: word }).slug).toBe('reserved');
    }
  });

  it('wants the end after the start', () => {
    expect(
      validate({ ...ok, startsAt: '2026-12-02T09:00', endsAt: '2026-12-01T09:00' }).endsAt,
    ).toBe('before-start');
    expect(validate({ ...ok, startsAt: '2026-12-01T09:00', endsAt: '2026-12-02T09:00' })).toEqual(
      {},
    );
  });
});

describe('mapProblems', () => {
  it('puts the API field problems on the form fields', () => {
    expect(
      mapProblems([
        { path: 'slug', code: 'reserved' },
        { path: 'title', code: 'required' },
        { path: 'linked.id', code: 'format' },
        { path: 'endsAt', code: 'before-start' },
        { path: 'seo.title', code: 'too-long' },
      ]),
    ).toEqual({
      fields: {
        slug: 'reserved',
        title: 'required',
        linkedId: 'invalid',
        endsAt: 'before-start',
      },
      other: ['seo.title:too-long'],
    });
  });
});

describe('requestOf', () => {
  it('sends the template, the trimmed title, the slug and no link or window by default', () => {
    expect(requestOf({ ...ok, title: '  Eid hours ' }, () => null)).toEqual({
      templateKey: 'info-page',
      title: 'Eid hours',
      slug: 'eid-hours',
      linked: null,
      startsAt: null,
      endsAt: null,
    });
  });

  it('links a category and sends the window as instants', () => {
    const body = requestOf(
      { ...ok, linkedId: 'c1', startsAt: '2026-12-01T09:00', endsAt: '2026-12-02T09:00' },
      (local) => `${local}:00Z`,
    );
    expect(body).toMatchObject({
      linked: { type: 'category', id: 'c1' },
      startsAt: '2026-12-01T09:00:00Z',
      endsAt: '2026-12-02T09:00:00Z',
    });
  });
});

describe('where the page starts', () => {
  const when = () => null;
  it('sends the template only for a blank page', () => {
    expect(requestOf(ok, when)).toMatchObject({ templateKey: 'info-page' });
    expect(requestOf(ok, when)).not.toHaveProperty('startFrom');
  });

  it('sends the arrangement, the saved layout or the page to copy, and no template', () => {
    const pick = (start: string, copyOf = '') => requestOf({ ...ok, start, copyOf }, when);
    expect(pick('arrangement:sale-campaign')).toMatchObject({
      startFrom: { kind: 'arrangement', key: 'sale-campaign' },
    });
    expect(pick('saved:L1')).toMatchObject({ startFrom: { kind: 'saved', layoutId: 'L1' } });
    expect(pick('copy', 'P1')).toMatchObject({ startFrom: { kind: 'copy', pageId: 'P1' } });
    for (const start of ['arrangement:sale-campaign', 'saved:L1', 'copy']) {
      expect(pick(start, 'P1')).not.toHaveProperty('templateKey');
    }
  });

  it('maps the API problems of the start on its own fields', () => {
    expect(
      mapProblems([
        { path: 'startFrom.key', code: 'enum' },
        { path: 'startFrom.pageId', code: 'format' },
      ]).fields,
    ).toEqual({ start: 'invalid', copyOf: 'invalid' });
  });
});
