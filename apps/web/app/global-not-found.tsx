import { NotFoundView } from '../src/errors/not-found-view.tsx';
import { SiteDocument } from '../src/shell/site-document.tsx';
import { loadStorefrontContent } from '../src/storefront/source.ts';

export {
  siteMetadata as generateMetadata,
  siteViewport as viewport,
} from '../src/shell/site-document.tsx';

/**
 * The 404 page of an address no route has. With two root layouts there is no single one around it,
 * so it draws the document itself. A page that calls `notFound()` shows `(shop)/not-found.tsx`.
 */
export default async function GlobalNotFound() {
  const content = await loadStorefrontContent();
  return (
    <SiteDocument>
      <NotFoundView categories={content.categories} />
    </SiteDocument>
  );
}
