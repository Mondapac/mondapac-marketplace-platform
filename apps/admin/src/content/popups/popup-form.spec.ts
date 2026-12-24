import { describe, expect, it } from 'vitest';

import {
  areaCodes,
  ctaPathAllowed,
  emptyForm,
  formOf,
  hasErrors,
  mapProblems,
  newRow,
  requestOf,
  sameForm,
  validate,
  withOfferEnd,
  type PopupFormState,
} from './popup-form.ts';
import type { PopupDetail, PopupOfferView, PopupVersion } from './popup-types.ts';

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

  it('sends the phone picture beside the main one, and maps its problems', () => {
    const picture = { imageRef: UUID, alt: 'Dates' };
    const imageOf = (patch: Partial<PopupFormState>) =>
      (requestOf(filled(patch), ZONE, false)?.content as { image: unknown }).image;
    const main = { ref: UUID, alt: 'Dates', decorative: false };
    // Always named: the API refuses a change that says nothing about it.
    expect(imageOf(picture)).toEqual({ ...main, phone: null });
    expect(imageOf({ ...picture, phoneRef: 'apple' })).toEqual({
      ...main,
      phone: { ref: 'apple' },
    });
    expect(
      mapProblems(filled(picture), [
        { path: 'content.image.ref', code: 'not-found' },
        { path: 'content.image.phone.ref', code: 'not-found' },
      ]).fields,
    ).toEqual({ imageRef: 'gone', phoneRef: 'gone' });
  });

  it('checks areas and page rows', () => {
    expect(validate(filled({ areas: 'greater-brisbane' }), ZONE).fields.areas).toBeUndefined();
    expect(validate(filled({ areas: 'greater_brisbane' }), ZONE).fields.areas).toBe('format');
    expect(validate(filled({ areas: 'north, north' }), ZONE).fields.areas).toBe('duplicate');
    const refused = [{ path: 'targeting.areas[1]', code: 'format' }];
    expect(mapProblems(filled({}), refused)).toEqual({
      fields: { areas: 'format' },
      rows: {},
      other: [],
    });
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
    const create = requestOf(filled({ areas: 'north\nsouth' }), ZONE, true);
    expect(create?.format).toBe('modal');
    expect(requestOf(filled(), ZONE, false)).not.toHaveProperty('format');
    expect(create).toMatchObject({
      internalName: 'Summer offer',
      targeting: { areas: ['north', 'south'], devices: 'all' },
      timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
    });
    const never = requestOf(filled({ neverAgain: true, trigger: 'scroll' }), ZONE, false);
    expect(never?.timing).toEqual({ trigger: 'scroll', restDays: null, maxViews: 3 });
    expect(requestOf(filled({ startsAt: '' }), ZONE, true)).toBeNull();
  });

  it('ends with the offer: its end, at most 90 days after the start, and only beside one', () => {
    const promotion = { kind: 'promotion', id: UUID } as const;
    const view = (endsAt: string | null, status: PopupOfferView['status'] = 'found') =>
      ({ status, endsAt }) as PopupOfferView;
    const form = filled({ offer: promotion, endsWithOffer: true });
    const end = (offer: PopupOfferView | undefined, of = form) =>
      withOfferEnd(of, offer, ZONE).endsAt;
    expect(end(view('2026-12-20T13:59:00Z'))).toBe('2026-12-20T23:59');
    // 90 days after 4 Dec 2026, 10:00 in Brisbane.
    expect(end(view('2027-06-01T00:00:00Z'))).toBe('2027-03-04T10:00');
    expect(end(view(null))).toBe('2027-03-04T10:00');
    // The end stays as it stands while the offer cannot be read, or when it is not followed.
    expect(end(undefined)).toBe(form.endsAt);
    expect(end(view(null, 'unavailable'))).toBe(form.endsAt);
    const own = filled({ offer: promotion });
    expect(end(view('2026-12-20T13:59:00Z'), own)).toBe(own.endsAt);

    expect(requestOf(form, ZONE, false)).toMatchObject({ endsWithOffer: true });
    for (const offer of [null, { kind: 'first-order' }, { kind: 'promotion', id: '' }] as const) {
      expect(requestOf({ ...form, offer }, ZONE, false)).toMatchObject({ endsWithOffer: false });
    }
    expect(mapProblems(form, [{ path: 'endsWithOffer', code: 'required' }]).fields).toEqual({
      endsAt: 'required',
    });
  });

  it('keeps the linked offer: reads it from the draft and sends it back on every save', () => {
    const offer = { kind: 'promotion', id: UUID } as const;
    const version: PopupVersion = {
      id: UUID,
      versionNo: 1,
      internalName: 'Summer offer',
      format: 'modal',
      content: {
        eyebrow: null,
        headline: 'Save on your first order',
        body: null,
        ctaLabel: 'Shop offers',
        ctaPath: '/offers',
        dismissLabel: null,
        image: null,
        offer,
      },
      targeting: { audience: 'everyone', devices: 'all', areas: [], pages: [] },
      timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
      priority: 50,
      startsAt: '2026-12-04T00:00:00.000Z',
      endsAt: '2026-12-11T00:00:00.000Z',
      endsWithOffer: false,
      createdAt: '2026-12-04T00:00:00.000Z',
      approvedAt: null,
    };
    const popup: PopupDetail = {
      id: UUID,
      format: 'modal',
      internalName: 'Summer offer',
      status: 'draft',
      startsAt: version.startsAt,
      endsAt: version.endsAt,
      priority: 50,
      hasDraft: true,
      updatedAt: version.createdAt,
      attention: [],
      draft: version,
      live: null,
      blockedFields: [],
      offers: {},
      pending: false,
      submittedBy: null,
      ownDraft: false,
      versions: [],
    };
    const form = formOf(popup, ZONE);
    expect(form.offer).toEqual(offer);
    expect(requestOf(form, ZONE, false)?.content).toMatchObject({ offer });
    // Stored content leaves out a missing offer; the change still names it, as null.
    const plain = { ...version.content! };
    delete plain.offer;
    const without = formOf({ ...popup, draft: { ...version, content: plain } }, ZONE);
    expect(without.offer).toBeNull();
    expect(requestOf(without, ZONE, false)?.content).toHaveProperty('offer', null);
    expect(requestOf(filled(), ZONE, true)?.content).toHaveProperty('offer', null);
  });

  it('compares forms by value, not by row key', () => {
    const a = filled();
    const b = { ...a, pages: [newRow('home')] };
    expect(sameForm(a, b)).toBe(true);
    expect(sameForm(a, { ...a, headline: 'Other' })).toBe(false);
  });

  it('splits area ids on commas and whitespace', () => {
    expect(areaCodes(' A,\nb  c ')).toEqual(['a', 'b', 'c']);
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

  it('wants the offer named once a kind of offer is chosen', () => {
    const of = (offer: PopupFormState['offer']) => validate(filled({ offer }), ZONE).fields.offer;
    expect(of(null)).toBeUndefined();
    expect(of({ kind: 'first-order' })).toBeUndefined();
    expect(of({ kind: 'promotion', id: '' })).toBe('required');
    expect(of({ kind: 'promotion', id: UUID })).toBeUndefined();
    expect(of({ kind: 'product-special', productId: '' })).toBe('required');
    expect(of({ kind: 'product-special', productId: UUID })).toBeUndefined();
  });

  it('puts a refusal of the offer on the offer', () => {
    const mapped = mapProblems(filled(), [{ path: 'content.offer.productId', code: 'format' }]);
    expect(mapped.fields.offer).toBe('format');
    expect(mapped.other).toEqual([]);
  });
});
