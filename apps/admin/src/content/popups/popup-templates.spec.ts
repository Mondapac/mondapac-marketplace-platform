import { describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { hasNumbers } from './popup-fields.tsx';
import { hasErrors, requestOf, validate } from './popup-form.ts';
import { problemCounts, sectionStates } from './popup-sections.ts';
import { POPUP_TEMPLATES, startForm, type PopupTemplate } from './popup-templates.ts';

const ZONE = 'Australia/Brisbane';
const NOW = new Date('2026-12-23T00:00:00Z');
const NONE = { fields: {}, rows: {} };
const form = (template: PopupTemplate, format: 'modal' | 'top-bar' = 'modal') =>
  startForm(format, template, { headline: 'Hello', ctaLabel: 'Go', body: 'Text' }, NOW, ZONE);

describe('popup templates', () => {
  it('leave only what the admin must choose', () => {
    const open = (template: PopupTemplate) => problemCounts(validate(form(template), ZONE));
    const name = { content: 1, offer: 0, where: 0, timing: 0, order: 0 };
    for (const template of ['welcome', 'delivery', 'announcement', 'blank'] as const) {
      expect(open(template)).toEqual(name);
    }
    expect(open('campaign')).toEqual({ ...name, offer: 1 });
    // The category is still to be named: it never turns into every category by itself.
    expect(open('category')).toEqual({ ...name, where: 1 });
  });

  it('send every category page once "Include subcategories" is off', () => {
    const start = { ...form('category'), internalName: 'Sale' };
    const pages = start.pages.map((row) => ({ ...row, includeSubcategories: false }));
    const all = { ...start, pages };
    expect(hasErrors(validate(all, ZONE))).toBe(false);
    expect(requestOf(all, ZONE, true)?.targeting).toMatchObject({ pages: [{ scope: 'category' }] });
  });

  it('give a top bar no small line and no text', () => {
    for (const template of POPUP_TEMPLATES) {
      expect(form(template, 'top-bar')).toMatchObject({ format: 'top-bar', body: '', eyebrow: '' });
    }
  });

  it('have words without an amount, a date or a condition', () => {
    const words = Object.values(messages.content.popups.start.words).flatMap((each) =>
      Object.values(each),
    );
    expect(words.length).toBeGreaterThan(5);
    expect(words.filter(hasNumbers)).toEqual([]);
  });
});

describe('the section list', () => {
  it('ticks what is complete, and shows errors only once the form marks them', () => {
    const found = validate(form('campaign'), ZONE);
    expect(sectionStates(NONE, found)).toMatchObject({
      content: { kind: 'open' },
      offer: { kind: 'open' },
      where: { kind: 'complete' },
    });
    expect(sectionStates(found, found)).toMatchObject({
      content: { kind: 'errors', count: 1 },
      offer: { kind: 'errors', count: 1 },
      order: { kind: 'complete' },
    });
  });
});

describe('a number typed by hand', () => {
  it('is a digit of any script, a currency or a percent sign', () => {
    for (const text of ['20 off', '$ off', 'half % off', '۱۰ دلار', '€']) {
      expect(hasNumbers(text)).toBe(true);
    }
    expect(hasNumbers('Free delivery this weekend')).toBe(false);
  });
});
