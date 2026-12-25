import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { catalogStateFor } from '../../../../src/catalog/catalog-states.tsx';
import { EditForm } from '../../../../src/catalog/edit-form.tsx';
import { ProductDetail } from '../../../../src/catalog/product-detail.tsx';
import { ProductRevisions } from '../../../../src/catalog/product-revisions.tsx';
import {
  EDIT_PERMISSION,
  type OfferListPage,
  type PhotoList,
  type PhotoQuota,
  type ProductOptions,
  type ProductView,
  VIEW_PERMISSION,
} from '../../../../src/catalog/types.ts';
import { PRICE_VIEW_PERMISSION } from '../../../../src/price/types.ts';
import { beforeApprovalOf, isUuid, loadCatalogPage } from '../../../../src/server/catalog-page.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('catalog.products.title') };
}

/** One product: the editable form for a seller who may edit, the read-only detail otherwise. */
export default async function ProductPage({
  params,
}: {
  readonly params: Promise<{ productId: string }>;
}) {
  const { productId } = await params;
  if (!isUuid(productId)) notFound();
  const t = await getTranslations();
  const title = t('catalog.products.title');
  const waiting = { whileWaiting: true };
  const page = await loadCatalogPage<ProductView>(
    `catalog/seller/products/${productId}`,
    VIEW_PERMISSION,
    waiting,
  );
  const state = await catalogStateFor(page, 's_products', title);
  if (state !== null || page.kind !== 'ok') return state;
  if (!page.session.permissionKeys.includes(EDIT_PERMISSION)) {
    return (
      <SellerShell session={page.session} activeId="s_products" title={title}>
        <div className="flex flex-col gap-8">
          <ProductDetail product={page.body} canEdit={false} />
          <ProductRevisions productId={page.body.productId} />
        </div>
      </SellerShell>
    );
  }
  const options = await loadCatalogPage<ProductOptions>(
    'catalog/seller/products/options',
    EDIT_PERMISSION,
    waiting,
  );
  if (options.kind !== 'ok') return catalogStateFor(options, 's_products', title);
  const beforeApproval = beforeApprovalOf(options.session, options.body) !== null;
  // A photo list that cannot be read leaves the rest of the form usable.
  const photos = await loadCatalogPage<PhotoList>(
    `catalog/seller/products/${productId}/images`,
    VIEW_PERMISSION,
    waiting,
  );
  // Background removal this month (photo studio 2d); unread, the section shows no counter.
  // It starts with the approval, so a waiting seller has none.
  const quota = beforeApproval
    ? null
    : await loadCatalogPage<PhotoQuota>('catalog/seller/photo-studio/quota', VIEW_PERMISSION);
  // The draft's price is on its offer; without the offer the form simply has no link to it.
  const mayPrice = page.session.permissionKeys.includes(PRICE_VIEW_PERMISSION);
  const offers =
    beforeApproval && mayPrice
      ? await loadCatalogPage<OfferListPage>(
          `catalog/seller/offers?productIds=${productId}`,
          VIEW_PERMISSION,
          waiting,
        )
      : null;
  const offerId = offers?.kind === 'ok' ? offers.body.items[0]?.offerId : undefined;
  const storefront = panelConfig().storefrontOrigin;
  return (
    <SellerShell session={page.session} activeId="s_products" title={title}>
      <div className="flex flex-col gap-8">
        <EditForm
          // Add sizes changes the product under the form: the form starts again from what is read.
          key={`${page.body.variantModel}-${page.body.version ?? 0}`}
          product={page.body}
          photos={photos.kind === 'ok' ? photos.body.images : null}
          photoQuota={quota?.kind === 'ok' ? quota.body : null}
          upgradeUrl={storefront === null ? null : `${storefront}/help/contact?topic=selling`}
          locales={options.body.locales.supported}
          defaultLocale={options.body.locales.default}
          marketName={panelConfig().marketName}
          csrfToken={page.session.csrfToken}
          beforeApproval={beforeApproval}
          priceHref={offerId === undefined ? null : `/offers/${offerId}/prices`}
        />
        {/* Every version sent for review, newest first (revision history phase 4). */}
        {beforeApproval ? null : <ProductRevisions productId={page.body.productId} />}
      </div>
    </SellerShell>
  );
}
