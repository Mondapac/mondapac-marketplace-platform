import { Banner, EmptyState, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { getLocale, getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { beforeApprovalOf } from '../server/catalog-page.ts';
import { SellerShell } from '../server/seller-shell.tsx';
import { readSellerZone } from '../server/seller-zone.ts';
import { serverGet } from '../server/server-fetch.ts';
import type { SellerSession } from '../server/session.ts';
import { formatInstant } from './format.ts';
import type { ProductRow } from './products-list-types.ts';
import type { ProductOptions } from './types.ts';

/** The API's page maximum, which is also the highest limit a Market may set. */
const LIST = 'catalog/seller/products?limit=50';

/**
 * The Products page of a seller waiting for approval (ADR-0071 decision 2): the few products it
 * prepares, each opened from its name. Import, export, offers on platform products and the full
 * list come with the approval.
 */
export async function productsBeforeApproval(
  title: string,
  session: SellerSession,
): Promise<React.ReactElement> {
  const t = await getTranslations();
  const locale = await getLocale();
  const [options, list] = await Promise.all([
    serverGet<ProductOptions>('catalog/seller/products/options'),
    serverGet<{ readonly items: readonly ProductRow[] }>(LIST),
  ]);
  if (options.kind === 'signed-out' || list.kind === 'signed-out') redirect('/session-ended');
  if (options.kind !== 'ok') {
    return <LoadError message={t('catalog.error.unavailable')} retryLabel={t('load.retry')} />;
  }
  const before = beforeApprovalOf(session, options.body);
  if (list.kind !== 'ok' || before === null) {
    return <LoadError message={t('catalog.error.unavailable')} retryLabel={t('load.retry')} />;
  }
  const zone = session.timezone ?? (await readSellerZone());
  const items = list.body.items;
  const mayAdd = options.body.sellerCanCreateProduct && before.products < before.maxProducts;
  const add = (
    <LinkButton variant="primary" href="/products/new">
      {t('catalog.products.add')}
    </LinkButton>
  );
  return (
    <SellerShell session={session} activeId="s_products" title={title}>
      <div className="flex flex-col gap-4">
        <PageHeader
          title={title}
          {...(mayAdd && items.length > 0 ? { actions: add } : {})}
          actionsSlot={false}
        />
        <Banner tone="info">{t('catalog.products.before-approval.about')}</Banner>
        {items.length === 0 ? (
          <EmptyState
            size="page"
            icon="package"
            title={t('catalog.products.before-approval.empty-title')}
            body={t('catalog.products.before-approval.empty-body', { max: before.maxProducts })}
            {...(mayAdd ? { action: add } : {})}
          />
        ) : (
          <>
            <p className="text-sm text-fg-muted">
              {t('catalog.products.before-approval.count', {
                count: before.products,
                max: before.maxProducts,
              })}
              {before.products >= before.maxProducts
                ? ` ${t('catalog.products.before-approval.full')}`
                : ''}
            </p>
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {items.map((row) => (
                <li key={row.productId}>
                  <a
                    href={`/products/${row.productId}`}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                  >
                    <span className="min-w-0 break-words font-medium text-link underline">
                      <bdi>{row.draftName ?? row.name ?? t('catalog.products.unnamed')}</bdi>
                    </span>
                    <span className="text-sm text-fg-muted">
                      <bdi>{row.productCode}</bdi> · {t('catalog.col.changed')}{' '}
                      {formatInstant(row.lastChangedAt, locale, zone)}
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </SellerShell>
  );
}
