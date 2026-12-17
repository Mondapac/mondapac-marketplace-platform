import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { Footer } from '../../src/shell/footer.tsx';
import { Header } from '../../src/shell/header.tsx';
import { StoreProvider } from '../../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../../src/storefront/sample-cart.ts';
import { siteLogoOf } from '../../src/storefront/site-logo.ts';

const scenario = new URLSearchParams(location.search).get('s') ?? 'none';
const sizes = (id: string, a: string, b: string) => {
  const of = (size: string) => ({
    png: `/storefront/site-logo-images/AU/${id}/${size}`,
    webp: `/storefront/site-logo-images/AU/${id}/${size}.webp`,
    avif: `/storefront/site-logo-images/AU/${id}/${size}.avif`,
  });
  return { [a]: of(a), [b]: of(b) };
};
const W = '11111111-1111-4111-8111-111111111111';
const M = '22222222-2222-4222-8222-222222222222';
const F = '33333333-3333-4333-8333-333333333333';
const wide = (id: string) => ({
  imageId: id,
  width: 400,
  height: 80,
  sizes: sizes(id, 'h40', 'h80'),
});
const mark = { imageId: M, width: 128, height: 128, sizes: sizes(M, 'm32', 'm64') };
const logo =
  scenario === 'none'
    ? undefined
    : siteLogoOf(
        {
          logo: {
            main: wide(W),
            mark: scenario === 'mark' ? mark : null,
            footer: scenario === 'mark' ? wide(F) : null,
            altText: 'Mondapac halal marketplace',
          },
        },
        location.origin,
      );
createRoot(document.getElementById('root')!).render(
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
      <div className="page">
        <Header delivery={{ label: 'Brisbane' } as never} logo={logo} />
        <div style={{ height: 120 }} />
        <Footer area="Brisbane" logo={logo} />
      </div>
    </StoreProvider>
  </NextIntlClientProvider>,
);
