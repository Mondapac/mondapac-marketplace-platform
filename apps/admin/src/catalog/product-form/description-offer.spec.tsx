// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../../messages/en.json';
import { DescriptionOfferNote, withDescriptionOffer } from './description-offer.tsx';

afterEach(() => cleanup());

describe('the retired Description detail in the form (core group phase 3)', () => {
  const fill = { locale: 'en-AU', text: 'Sweet dates', kind: 'fill' as const };
  const differs = { locale: 'en-AU', text: 'Old <b>text</b>', kind: 'differs' as const };
  const note = (offers: readonly (typeof fill | typeof differs)[], current: string) =>
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <DescriptionOfferNote offers={offers} locale="en-AU" current={current} />
      </NextIntlClientProvider>,
    );

  it('fills only an empty description of the same language', () => {
    expect(withDescriptionOffer('', [fill], 'en-AU')).toBe('Sweet dates');
    expect(withDescriptionOffer('  ', [fill], 'en-AU')).toBe('Sweet dates');
    expect(withDescriptionOffer('Mine', [fill], 'en-AU')).toBe('Mine');
    expect(withDescriptionOffer('', [fill], 'ja')).toBe('');
    expect(withDescriptionOffer('', [differs], 'en-AU')).toBe('');
  });

  it('notes the moved text until it is changed', () => {
    const { rerender } = note([fill], 'Sweet dates');
    expect(screen.getByText(/Moved here from the old Description detail/)).toBeTruthy();
    rerender(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <DescriptionOfferNote offers={[fill]} locale="en-AU" current="Sweet dates, edited" />
      </NextIntlClientProvider>,
    );
    expect(screen.queryByText(/Moved here/)).toBeNull();
  });

  it('shows a different old text as plain text beside the description', () => {
    note([differs], 'Medjool dates');
    expect(screen.getByText('This product also had a separate Description detail')).toBeTruthy();
    expect(screen.getByText('Old <b>text</b>')).toBeTruthy();
    expect(document.querySelector('b')).toBeNull();
  });
});
