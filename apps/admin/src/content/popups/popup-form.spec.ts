import { describe, expect, it } from 'vitest';

import {
  areaIds,
  ctaPathAllowed,
  emptyForm,
  hasErrors,
  mapProblems,
  newRow,
  requestOf,
  sameForm,
  validate,
  type PopupFormState,
} from './popup-form.ts';

const ZONE = 'Australia/Brisbane';
const NOW = new Date('2026-12-04T00:00:00.000Z');
const UUID = '11111111-1111-4111-8111-111111111111';

const filled = (patch: Partial<PopupFormState> = {}): PopupFormState => ({
  ...emptyForm(NOW, ZONE),
  internalName: 'Summer offer',
  headline: 'Save on your first order',
  ctaLabel: 'Shop offers',
  ...patch,
});

describe('popup form', () => {
  it('accepts a filled new popup', () => {
    expect(hasErrors(validate(filled(), ZONE))).toBe(false);
  });

  it('requires the name, headline and button label', () => {
    const { fields } = validate(emptyForm(NOW, ZONE), ZONE);
    expect(fields.internalName).toBe('required');
    expect(fields.headline).toBe('required');
    expect(fields.ctaLabel).toBe('required');
  });

  it('refuses markup and over-long text', () => {
    expect(validate(filled({ headline: '<b>x</b>' }), ZONE).fields.headline).toBe('markup');
    expect(validate(filled({ headline: 'x'.repeat(500) }), ZONE).fields.headline).toBe('length');
  });

  it('checks the button path against the allowed site paths', () => {
    expect(ctaPathAllowed('/offers')).toBe(true);
    expect(ctaPathAllowed('//evil.example')).toBe(false);
    expect(ctaPathAllowed('https://evil.example')).toBe(false);
    expect(ctaPathAllowed('/offers/../x')).toBe(false);
    expect(ctaPathAllowed('/not-a-root')).toBe(false);
  });

  it('needs alt text for a non-decorative image', () => {
    expect(validate(filled({ imageRef: 'hero', alt: '' }), ZONE).fields.alt).toBe('required');
    expect(validate(filled({ imageRef: 'hero', decorative: true }), ZONE).fields.alt).toBe(
      undefined,
    );
  });

  it('checks areas and page rows', () => {
    expect(validate(filled({ areas: 'nope' }), ZONE).fields.areas).toBe('format');
    expect(validate(filled({ areas: `${UUID}, ${UUID}` }), ZONE).fields.areas).toBe('duplicate');
    const seller = newRow('seller');
    expect(validate(filled({ pages: [seller] }), ZONE).rows[seller.key]).toBe('required');
    const a = newRow('seller');
    const b = newRow('seller');
    const dup = validate(
      filled({
        pages: [
          { ...a, scopeId: UUID },
          { ...b, scopeId: UUID },
        ],
      }),
      ZONE,
    );
    expect(dup.rows[b.key]).toBe('duplicate');
  });

  it('checks timing ranges and the window', () => {
    expect(validate(filled({ delaySeconds: '99' }), ZONE).fields.delaySeconds).toBe('range');
    expect(validate(filled({ restDays: '0' }), ZONE).fields.restDays).toBe('range');
    expect(validate(filled({ restDays: '0', neverAgain: true }), ZONE).fields.restDays).toBe(
      undefined,
    );
    expect(validate(filled({ maxViews: '11' }), ZONE).fields.maxViews).toBe('range');
    const base = filled();
    expect(validate({ ...base, endsAt: base.startsAt }, ZONE).fields.endsAt).toBe('before-start');
    expect(validate({ ...base, endsAt: '2030-01-01T00:00' }, ZONE).fields.endsAt).toBe('too-long');
  });

  it('builds the create and update bodies', () => {
    const create = requestOf(filled({ areas: UUID.toUpperCase() }), ZONE, true);
    expect(create?.format).toBe('modal');
    expect(requestOf(filled(), ZONE, false)).not.toHaveProperty('format');
    expect(create).toMatchObject({
      internalName: 'Summer offer',
      targeting: { areas: [UUID], devices: 'all' },
      timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
    });
    const never = requestOf(filled({ neverAgain: true, trigger: 'scroll' }), ZONE, false);
    expect(never?.timing).toEqual({ trigger: 'scroll', restDays: null, maxViews: 3 });
    expect(requestOf(filled({ startsAt: '' }), ZONE, true)).toBeNull();
  });

  it('compares forms by value, not by row key', () => {
    const a = filled();
    const b = { ...a, pages: [newRow('home')] };
    expect(sameForm(a, b)).toBe(true);
    expect(sameForm(a, { ...a, headline: 'Other' })).toBe(false);
  });

  it('splits area ids on commas and whitespace', () => {
    expect(areaIds(' A,\nb  c ')).toEqual(['a', 'b', 'c']);
  });

  it('maps API problems onto fields and rows', () => {
    const form = filled();
    const mapped = mapProblems(form, [
      { path: 'content.headline', code: 'length' },
      { path: 'targeting.pages[0]', code: 'format' },
      { path: 'something.else', code: 'weird' },
    ]);
    expect(mapped.fields.headline).toBe('length');
    expect(mapped.rows[form.pages[0]!.key]).toBe('format');
    expect(mapped.other).toEqual([{ path: 'something.else', code: 'weird' }]);
  });
});
