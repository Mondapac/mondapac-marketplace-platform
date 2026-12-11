// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { PhotoStudioCard } from './photo-studio-card.tsx';
import { sellerPhotoStudioOf, type SellerPhotoStudio } from './photo-studio-types.ts';

const READ: SellerPhotoStudio = {
  studioEnabled: true,
  cutoutAvailable: true,
  used: 42,
  resetsOn: '2027-01-01',
  photos: {
    photos: 20,
    studio: 12,
    original: 4,
    originalForced: 1,
    processing: 2,
    failed: 0,
    waiting: 2,
  },
};
const PLAN = {
  value: { cutoutMode: 'automatic', cutoutsPerMonth: 300, whenLimitReached: 'no-cutout' },
  source: 'plan',
  endsAt: null,
} as const;
const OVERRIDE = { ...PLAN, source: 'override', endsAt: '2027-02-01T00:00:00Z' } as const;

const view = (props: Partial<Parameters<typeof PhotoStudioCard>[0]> = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PhotoStudioCard studio={READ} grant={PLAN} showGrant zone="Australia/Brisbane" {...props} />
    </NextIntlClientProvider>,
  );

afterEach(cleanup);

describe('seller Photo studio card (photo studio 3i)', () => {
  it('shows the plan’s mode and limit, this month’s count and the photo counts', () => {
    view();
    expect(screen.getByText('Photo studio')).toBeTruthy();
    expect(screen.getByText('Automatic')).toBeTruthy();
    expect(screen.getByText('300 photos a month')).toBeTruthy();
    expect(screen.getByText(/42 of 300, starts again 1 Jan 2027/u)).toBeTruthy();
    expect(screen.getByText('4 (1 forced by an admin)')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
  });

  it('marks a mode that comes from an open override', () => {
    view({ grant: OVERRIDE });
    expect(screen.getByText(/Override until/u)).toBeTruthy();
  });

  it('leaves out the quota rows when the seller’s mode is off', () => {
    view({
      grant: { ...PLAN, value: { ...PLAN.value, cutoutMode: 'off', cutoutsPerMonth: 0 } },
    });
    expect(screen.queryByText('Used this month')).toBeNull();
  });

  it('says the Market’s cutout switch comes first when it is off', () => {
    view({ studio: { ...READ, cutoutAvailable: false } });
    expect(screen.getByText(/Background removal is off in this Market/u)).toBeTruthy();
  });

  it('says the studio is off in the Market', () => {
    view({ studio: { ...READ, studioEnabled: false, cutoutAvailable: false } });
    expect(screen.getByText(/The photo studio is off in this Market/u)).toBeTruthy();
  });

  it('points at the failed photos', () => {
    view({ studio: { ...READ, photos: { ...READ.photos, failed: 3 } } });
    expect(screen.getByText(/3 photos have failed in the studio/u)).toBeTruthy();
  });

  it('hides the seller rows when the role cannot read memberships', () => {
    view({ grant: null, showGrant: false });
    expect(screen.queryByText('Background removal for this seller')).toBeNull();
    expect(screen.queryByText(/could not be read from the membership/u)).toBeNull();
  });

  it('says so when the membership answer could not be read', () => {
    view({ grant: null });
    expect(screen.getByText(/could not be read from the membership/u)).toBeTruthy();
  });

  it('says so when the numbers could not be read', () => {
    view({ studio: null });
    expect(screen.getByText(/could not be read/u)).toBeTruthy();
  });
});

describe('sellerPhotoStudioOf', () => {
  it('accepts the API answer and refuses anything else', () => {
    expect(sellerPhotoStudioOf(READ)).toEqual(READ);
    expect(sellerPhotoStudioOf(null)).toBeNull();
    expect(sellerPhotoStudioOf({ ...READ, photos: { ...READ.photos, failed: -1 } })).toBeNull();
    expect(sellerPhotoStudioOf({ ...READ, resetsOn: 'soon' })).toBeNull();
    expect(sellerPhotoStudioOf({ ...READ, used: '3' })).toBeNull();
  });
});
