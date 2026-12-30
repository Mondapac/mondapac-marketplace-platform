import type { ReactNode } from 'react';
import { SiteDocument } from '../../src/shell/site-document.tsx';

export {
  siteMetadata as generateMetadata,
  siteViewport as viewport,
} from '../../src/shell/site-document.tsx';

/** The root layout of every page but checkout (see `SiteDocument` for why there are two). */
export default function ShopLayout({ children }: { readonly children: ReactNode }) {
  return (
    <SiteDocument oneTapAllowed analyticsAllowed>
      {children}
    </SiteDocument>
  );
}
