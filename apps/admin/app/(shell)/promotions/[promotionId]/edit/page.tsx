import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { SELLERS_VIEW } from '../../../../../src/promotions-settings/types.ts';
import { VIEW_PERMISSION as CUSTOMERS_VIEW } from '../../../../../src/customers/types.ts';
import {
  FORM_OPTIONS_PATH,
  canEdit,
  formOf,
  type FormOptions,
} from '../../../../../src/promotions/form/promotion-form.ts';
import { PromotionFormPage } from '../../../../../src/promotions/form/promotion-form-page.tsx';
import {
  PROMOTIONS_MANAGE,
  isPointsReward,
  promotionPath,
  type PromotionDetail,
} from '../../../../../src/promotions/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('promotions');
  return { title: t('form.title-edit') };
}

/** Edits a platform promotion; its type, code and who pays stay as they were created. */
export default async function EditPromotionPage({
  params,
}: {
  readonly params: Promise<{ readonly promotionId: string }>;
}) {
  const { promotionId } = await params;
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
  const [options, read] = await Promise.all([
    serverGet<FormOptions>(FORM_OPTIONS_PATH),
    serverGet<PromotionDetail>(promotionPath(promotionId)),
  ]);
  for (const answer of [options, read]) {
    if (answer.kind === 'ok') continue;
    if (answer.kind === 'signed-out') redirect('/session-ended');
    if (answer.kind === 'forbidden') return shell(denied);
    // An unknown id, one of another Market and a Market with promotions off look the same.
    if (answer.kind === 'not-found' || answer.kind === 'invalid') notFound();
    return shell(<LoadError message={t('promotions.unavailable')} retryLabel={t('load.retry')} />);
  }
  if (options.kind !== 'ok' || read.kind !== 'ok') notFound();
  const saved = read.body;
  if (
    !canEdit({ ...saved, status: saved.displayStatus }) ||
    isPointsReward(saved.type, saved.budgetMinor)
  ) {
    return shell(<p className="text-fg-muted">{t('promotions.form.cannot-edit')}</p>);
  }
  return (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PromotionFormPage
        // After a reload of the page's data the form starts from what is stored now.
        key={saved.updatedAt}
        initial={formOf(saved, options.body)}
        saved={saved}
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
