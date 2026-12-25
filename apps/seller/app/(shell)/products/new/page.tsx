import { BackLink, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { catalogStateFor } from '../../../../src/catalog/catalog-states.tsx';
import { blankProduct } from '../../../../src/catalog/blank-product.ts';
import { EditForm } from '../../../../src/catalog/edit-form.tsx';
import { EDIT_PERMISSION, type ProductOptions } from '../../../../src/catalog/types.ts';
import { beforeApprovalOf, loadCatalogPage } from '../../../../src/server/catalog-page.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('catalog.create.title') };
}

export default async function NewProductPage() {
  const t = await getTranslations();
  const title = t('catalog.create.title');
  const page = await loadCatalogPage<ProductOptions>(
    'catalog/seller/products/options',
    EDIT_PERMISSION,
    { whileWaiting: true },
  );
  const state = await catalogStateFor(page, 's_products', title);
  if (state !== null || page.kind !== 'ok') return state;
  const before = beforeApprovalOf(page.session, page.body);
  const full = before !== null && before.products >= before.maxProducts;
  return (
    <SellerShell session={page.session} activeId="s_products" title={title}>
      {page.body.sellerCanCreateProduct && !full ? (
        <EditForm
          product={blankProduct(page.body)}
          photos={null}
          locales={page.body.locales.supported}
          defaultLocale={page.body.locales.default}
          marketName={panelConfig().marketName}
          csrfToken={page.session.csrfToken}
          add={{ options: page.body }}
          beforeApproval={before !== null}
        />
      ) : (
        <>
          {full ? <BackLink href="/products" label={t('catalog.create.back')} /> : null}
          <PageHeader title={title} className="mb-2" />
          <p className="text-fg-muted">
            {full
              ? t('catalog.create.error.before-approval-limit', { max: before.maxProducts })
              : t('catalog.create.closed')}
          </p>
        </>
      )}
    </SellerShell>
  );
}
