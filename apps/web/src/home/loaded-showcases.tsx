import type { SHOWCASE_SLOTS } from '../storefront/page-showcases.ts';
import { loadPageShowcases, type ShowcasePage } from '../storefront/page-showcases.ts';
import { Suspense } from 'react';
import { PageShowcases } from './page-showcases.tsx';

/**
 * The showcases of one slot of a system page, read on the server where the slot sits (the search
 * page's empty answer, the product page's end, the cart's end). Nothing is drawn while the page
 * has none or its read failed.
 */
async function Slot<P extends ShowcasePage>({
  page,
  slot,
  categorySlug,
  productId,
  soldOut,
}: {
  readonly page: P;
  readonly slot: (typeof SHOWCASE_SLOTS)[P][number];
  readonly categorySlug?: string;
  readonly productId?: string;
  readonly soldOut?: boolean;
}) {
  const showcases = await loadPageShowcases(page, {
    ...(categorySlug === undefined ? {} : { categorySlug }),
    ...(productId === undefined ? {} : { productId }),
    ...(soldOut === true ? { soldOut } : {}),
  });
  return <PageShowcases views={showcases[slot] ?? []} />;
}

/**
 * A slot of showcases that streams in: the page does not wait for its reads (the layout, the
 * category tree and the showcases answer), and nothing holds its place while they load.
 */
export function LoadedShowcases<P extends ShowcasePage>(props: {
  readonly page: P;
  readonly slot: (typeof SHOWCASE_SLOTS)[P][number];
  readonly categorySlug?: string;
  /** The product page's own product, left out of every showcase. */
  readonly productId?: string;
  /** No seller has the product page's own product in stock. */
  readonly soldOut?: boolean;
}) {
  return (
    <Suspense fallback={null}>
      <Slot {...props} />
    </Suspense>
  );
}
