import {
  loadPageShowcases,
  SHOWCASE_SLOTS,
  type ShowcasePage,
} from '../storefront/page-showcases.ts';
import { PageShowcases } from './page-showcases.tsx';

/**
 * The showcases of one slot of a system page, read on the server where the slot sits (the search
 * page's empty answer, the product page's end, the cart's end). Nothing is drawn while the page
 * has none or its read failed.
 */
export async function LoadedShowcases<P extends ShowcasePage>({
  page,
  slot,
  categorySlug,
}: {
  readonly page: P;
  readonly slot: (typeof SHOWCASE_SLOTS)[P][number];
  readonly categorySlug?: string;
}) {
  const showcases = await loadPageShowcases(
    page,
    categorySlug === undefined ? {} : { categorySlug },
  );
  return <PageShowcases views={showcases[slot] ?? []} />;
}
