import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SELLERS_VIEW } from '../../../../src/promotions-settings/types.ts';
import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../../../../src/customers/types.ts';
import {
  FORM_OPTIONS_PATH,
  canDuplicate,
  duplicateOf,
  emptyForm,
  isFormType,
  type FormOptions,
} from '../../../../src/promotions/form/promotion-form.ts';
import { PromotionFormPage } from '../../../../src/promotions/form/promotion-form-page.tsx';
import {
  PROMOTIONS_HREF,
  PROMOTIONS_MANAGE,
  promotionPath,
  type PromotionDetail,
} from '../../../../src/promotions/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('promotions');
  return { title: t('new.title') };
}

/** A new platform promotion: `?type=` opens an empty form, `?from=` a copy of a saved one. */
export default async function NewPromotionPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { type, from } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  const title = t('promotions.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PageHeader title={title} className="mb-4" />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('promotions.form.no-access')}</p>;
  if (!permissionKeys.includes(PROMOTIONS_MANAGE)) return shell(denied);
  const source = typeof from === 'string' ? from : null;
  // The type is asked on the list ("New promotion"); a form cannot open without one.
  if (source === null && !isFormType(type)) redirect(PROMOTIONS_HREF);
  const [options, copied] = await Promise.all([
    serverGet<FormOptions>(FORM_OPTIONS_PATH),
    source === null ? null : serverGet<PromotionDetail>(promotionPath(source)),
  ]);
  for (const read of [options, copied]) {
    if (read === null || read.kind === 'ok') continue;
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'forbidden') return shell(denied);
    // Promotions are off, or the promotion to copy is not there.
    if (read.kind === 'not-found' || read.kind === 'invalid') notFound();
    return shell(<LoadError message={t('promotions.unavailable')} retryLabel={t('load.retry')} />);
  }
  if (options.kind !== 'ok') notFound();
  const now = new Date().toISOString();
  const saved = copied?.kind === 'ok' ? copied.body : null;
  if (saved !== null && !canDuplicate(saved)) {
    return shell(<p className="text-fg-muted">{t('promotions.form.cannot-duplicate')}</p>);
  }
  if ((saved?.type ?? type) === 'GIFT_WITH_PURCHASE' && !options.body.gifts) {
    return shell(<p className="text-fg-muted">{t('promotions.form.gift.off')}</p>);
  }
  const initial =
    saved !== null
      ? duplicateOf(saved, options.body, now, t('promotions.form.copy-name', { name: saved.name }))
      : isFormType(type)
        ? emptyForm(type, options.body, now)
        : notFound();
  return (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PromotionFormPage
        initial={initial}
        saved={null}
        options={options.body}
        gates={{
          products: permissionKeys.includes('catalog.product.view'),
          brands: permissionKeys.includes('catalog.brand.read'),
          collections: permissionKeys.includes('storefront.showcase.read'),
          sellers: permissionKeys.includes(SELLERS_VIEW),
          customers: permissionKeys.includes(CUSTOMERS_VIEW),
        }}
        csrfToken={csrfToken}
      />
    </AdminShell>
  );
}
