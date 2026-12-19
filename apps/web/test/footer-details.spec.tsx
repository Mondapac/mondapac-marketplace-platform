// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { Footer } from '../src/shell/footer.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import {
  abnShown,
  footerDetailsOf,
  isNetworkLink,
  NO_FOOTER_DETAILS,
} from '../src/storefront/footer-details.ts';
import { shellFrom } from '../src/storefront/shell-source.ts';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import type { FooterDetails } from '../src/storefront/types.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: () => undefined, replace: () => undefined, prefetch: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(cleanup);

// The copyright line takes the year from the clock, never from a text.
const YEAR = new Date().getFullYear();

function mount(details?: FooterDetails) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialLiveCart={null}
        photoBase={null}
        departments={{}}
        initialDeliverTo={null}
        deliverGuess={null}
        live={false}
      >
        <Footer area="Brisbane" {...(details === undefined ? {} : { details })} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  return screen.getByRole('contentinfo');
}

describe('footer details answer', () => {
  it('keeps only https links on each network own host, in the fixed order', () => {
    const body = {
      social: [
        { network: 'x', url: 'https://x.com/mondapac' },
        { network: 'instagram', url: 'https://www.instagram.com/mondapac' },
        { network: 'facebook', url: 'http://facebook.com/mondapac' },
        { network: 'tiktok', url: 'https://tiktok.com.evil.example/x' },
        { network: 'youtube', url: 'https://youtube.com@evil.example/' },
        { network: 'myspace', url: 'https://myspace.com/x' },
        { network: 'instagram', url: 'https://instagram.com/second' },
      ],
      abn: '51824753556',
    };
    expect(footerDetailsOf(body)).toEqual({
      social: [
        { network: 'instagram', url: 'https://www.instagram.com/mondapac' },
        { network: 'x', url: 'https://x.com/mondapac' },
      ],
      abn: '51824753556',
      legalName: null,
      tradingName: null,
      address: null,
    });
  });

  it('shows nothing for an answer that is not well formed', () => {
    expect(footerDetailsOf(null)).toEqual(NO_FOOTER_DETAILS);
    expect(footerDetailsOf('x')).toEqual(NO_FOOTER_DETAILS);
    expect(footerDetailsOf({ social: 'x', abn: 12 })).toEqual(NO_FOOTER_DETAILS);
    expect(footerDetailsOf({ social: [], abn: '1234' })).toEqual(NO_FOOTER_DETAILS);
  });

  it('takes the Business details only when each text is plain and the address whole', () => {
    const address = {
      street: 'U 10 80 Example Esp',
      city: 'Clontarf',
      state: 'QLD',
      postcode: '4019',
      country: 'AU',
    };
    expect(
      footerDetailsOf({ social: [], abn: null, legalName: 'MONDA PAC PTY LTD', address }),
    ).toMatchObject({ legalName: 'MONDA PAC PTY LTD', tradingName: null, address });
    const refused = ['', ' MONDA', 'A<b>', 'A\u202EB', 'A\nB', 'A\u3164B', 'A  B', 'none', 'NONE'];
    const more = ['Cafe\u0301', 'e\u0301\u0301\u0301', 'M\u0410ND\u0410', 'A'.repeat(151), 12];
    for (const legalName of [...refused, ...more]) {
      expect(footerDetailsOf({ social: [], legalName }).legalName).toBeNull();
    }
    expect(footerDetailsOf({ social: [], tradingName: 'B'.repeat(100) }).tradingName).toBe(
      'B'.repeat(100),
    );
    expect(footerDetailsOf({ social: [], tradingName: 'B'.repeat(101) }).tradingName).toBeNull();
    expect(footerDetailsOf({ social: [], legalName: 'شرکت\u200Cنمونه' }).legalName).toBe(
      'شرکت\u200Cنمونه',
    );
    expect(
      footerDetailsOf({ social: [], address: { ...address, country: 'au' } }).address,
    ).toBeNull();
    expect(
      footerDetailsOf({ social: [], address: { ...address, street: undefined } }).address,
    ).toBeNull();
  });

  it('checks a link: https, own host, no port, no white space', () => {
    expect(isNetworkLink('whatsapp', 'https://wa.me/61400000000')).toBe(true);
    expect(isNetworkLink('whatsapp', 'https://wa.me:8443/x')).toBe(false);
    expect(isNetworkLink('whatsapp', 'https://wa.me/a b')).toBe(false);
    expect(isNetworkLink('whatsapp', 'javascript:alert(1)')).toBe(false);
  });

  it('formats an ABN and is carried by the shell content, empty when the read failed', () => {
    expect(abnShown('51824753556')).toBe('51 824 753 556');
    const ok = <T,>(body: T) => ({ kind: 'ok' as const, body });
    const failed = { kind: 'failed' as const };
    const shell = shellFrom({
      tree: ok({ categories: [] }),
      navigation: ok({}),
      footer: ok({ social: [{ network: 'x', url: 'https://x.com/m' }], abn: null }),
    });
    expect(shell.footer?.social).toHaveLength(1);
    expect(
      shellFrom({ tree: ok({ categories: [] }), navigation: ok({}), footer: failed }).footer,
    ).toEqual(NO_FOOTER_DETAILS);
  });
});

describe('Footer', () => {
  it('hides the whole icon row and shows no ABN when nothing is set', () => {
    const footer = mount();
    expect(within(footer).queryByRole('group', { name: 'Social media' })).toBeNull();
    expect(
      within(footer).getByText(
        (_, el) => el?.tagName === 'SPAN' && el.textContent === `© ${YEAR} Mondapac`,
      ),
    ).toBeTruthy();
    expect(footer.textContent).not.toContain('ABN');
    expect(footer.textContent).not.toContain('00 000 000 000');
  });

  it('shows only the given networks, each opening a new tab with no referrer or opener', () => {
    const footer = mount({
      social: [
        { network: 'instagram', url: 'https://www.instagram.com/mondapac' },
        { network: 'telegram', url: 'https://t.me/mondapac' },
      ],
      abn: '51824753556',
    });
    const group = within(footer).getByRole('group', { name: 'Social media' });
    const links = within(group).getAllByRole('link');
    expect(links.map((a) => a.getAttribute('aria-label'))).toEqual(['Instagram', 'Telegram']);
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://www.instagram.com/mondapac',
      'https://t.me/mondapac',
    ]);
    for (const a of links) {
      expect(a.getAttribute('target')).toBe('_blank');
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    expect(
      within(footer).getByText(
        (_, el) =>
          el?.tagName === 'SPAN' && el.textContent === `© ${YEAR} Mondapac · ABN 51 824 753 556`,
      ),
    ).toBeTruthy();
  });

  it('names the legal entity from Business details in the company line', () => {
    const footer = mount({ social: [], abn: '51824753556', legalName: 'MONDA PAC PTY LTD' });
    const name = within(footer).getByText('MONDA PAC PTY LTD');
    expect(name.tagName).toBe('BDI');
    expect(name.parentElement!.textContent).toBe(
      `© ${YEAR} MONDA PAC PTY LTD · ABN 51 824 753 556`,
    );
  });

  it('says Help centre where it said FAQs', () => {
    const footer = mount();
    expect(within(footer).getAllByRole('link', { name: 'Help centre' })).not.toHaveLength(0);
    expect(within(footer).queryByRole('link', { name: 'FAQs' })).toBeNull();
  });
});
