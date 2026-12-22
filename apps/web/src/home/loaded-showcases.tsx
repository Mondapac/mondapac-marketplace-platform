import { Suspense } from 'react';
import { moduleSlotsOf, loadPageSections, type SlotPage } from '../storefront/page-sections.ts';
import { SectionList } from './home-sections.tsx';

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
}: {
  readonly page: P;
  readonly slot: string;
  readonly categorySlug?: string;
  readonly productId?: string;
  readonly soldOut?: boolean;
}) {
  const bySlot = await loadPageSections(page, {
    ...(categorySlug === undefined ? {} : { categorySlug }),
    ...(productId === undefined ? {} : { productId }),
    ...(soldOut === true ? { soldOut } : {}),
  });
  const sections = bySlot[slot] ?? [];
  if (sections.length === 0) return null;
  return (
    <div className="page-showcases">
      <SectionList sections={sections} categories={[]} sellers={[]} />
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
