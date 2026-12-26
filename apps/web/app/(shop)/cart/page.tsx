import { getTranslations } from 'next-intl/server';
import { pageMetadata, seoDescription } from '../../../src/seo/metadata.ts';
import { LoadedShowcases } from '../../../src/home/loaded-showcases.tsx';
import { CartPage } from '../../../src/cart/cart-page.tsx';
import { hasSessionCookie } from '../../../src/storefront/session.ts';

export async function generateMetadata() {
  const [t, description] = await Promise.all([getTranslations('cart'), seoDescription('cart')]);
  return pageMetadata({ name: t('title'), description, path: '/cart', noindex: true });
}

export default async function CartRoute() {
  return (
    <>
      <CartPage guest={!(await hasSessionCookie())} />
      <LoadedShowcases page="cart" slot="below-cart" />
    </>
  );
}
