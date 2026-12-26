import type { ReactNode } from 'react';
import { SiteDocument } from '../../src/shell/site-document.tsx';
import { loadCustomer } from '../../src/storefront/customer-source.ts';

export {
  siteMetadata as generateMetadata,
  siteViewport as viewport,
} from '../../src/shell/site-document.tsx';

/**
 * The root layout of checkout and the pages after Pay: a document of its own (see `SiteDocument`).
 * Every visit loads it anew, so the server reads who is signed in: the buyer sees the address step
 * at once, not the log-in step until the browser has asked.
 */
export default async function CheckoutLayout({ children }: { readonly children: ReactNode }) {
  return <SiteDocument customer={await loadCustomer()}>{children}</SiteDocument>;
}
