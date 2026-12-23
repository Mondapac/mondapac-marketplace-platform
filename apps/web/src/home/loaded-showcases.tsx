import { Suspense } from 'react';
import { moduleSlotsOf, loadPageSlots, type SlotPage } from '../storefront/page-sections.ts';
import { LayoutOrList } from './home-sections.tsx';

/**
 * The modules of one slot of a system page (banner, shelf, showcase, text, questions), read on
 * the server where the slot sits and drawn in the slot's order. Nothing is drawn while the page
 * has none or its read failed.
 */
async function Slot<P extends SlotPage>({
  page,
  slot,
  categorySlug,
  productId,
  soldOut,
  sellerSlug,
}: {
  readonly page: P;
  readonly slot: string;
  readonly categorySlug?: string;
  readonly sellerSlug?: string;
  readonly productId?: string;
  readonly soldOut?: boolean;
}) {
  const bySlot = await loadPageSlots(page, {
    ...(categorySlug === undefined ? {} : { categorySlug }),
    ...(productId === undefined ? {} : { productId }),
    ...(soldOut === true ? { soldOut } : {}),
    ...(sellerSlug === undefined ? {} : { sellerSlug }),
  });
  const content = bySlot[slot];
  if (content === undefined || content.sections.length === 0) return null;
  return (
    <div className="page-showcases">
      <LayoutOrList
        sections={content.sections}
        layout={content.layout ?? undefined}
        categories={[]}
        sellers={[]}
      />
    </div>
  );
}

/**
 * A slot that streams in: the page does not wait for its reads (the layout, the category tree, the
 * shelves and the showcases answer), and nothing holds its place while they load.
 */
export function LoadedShowcases<P extends SlotPage>(props: {
  readonly page: P;
  /** A module slot of the page's template (see the shared module registry). */
  readonly slot: string;
  readonly categorySlug?: string;
  /** The store page's own store. */
  readonly sellerSlug?: string;
  /** The product page's own product, left out of every showcase. */
  readonly productId?: string;
  /** No seller has the product page's own product in stock. */
  readonly soldOut?: boolean;
}) {
  if (!moduleSlotsOf(props.page).includes(props.slot)) return null;
  return (
    <Suspense fallback={null}>
      <Slot {...props} />
    </Suspense>
  );
}
