import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';
import { DietReviewQueue } from '../../../src/diet-review/queue.tsx';
import {
  APPROVE_PERMISSION,
  VIEW_PERMISSION,
  type FoodNames,
} from '../../../src/diet-review/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('diet-review.title') };
}

interface Vocabulary {
  readonly allergens?: readonly { readonly code: string; readonly name: string }[];
  readonly diets?: readonly { readonly code: string; readonly name: string }[];
  readonly computedDiets?: readonly { readonly code: string; readonly name: string }[];
}

const byCode = (entries: readonly { readonly code: string; readonly name: string }[] = []) =>
  Object.fromEntries(
    entries
      .filter((entry) => typeof entry?.code === 'string' && typeof entry.name === 'string')
      .map((entry) => [entry.code, entry.name]),
  );

/**
 * The Diet review queue of food facts (catalog, diet and allergen DA2 API, DA3 page): the rows an
 * admin checks against the pack label, as a super list read by the browser through the panel's own
 * routes, with the decision drawer. The allergen and diet names come from the Market's food
 * vocabulary; when it cannot be read the codes show as they are.
 */
export default async function DietReviewsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('diet-review.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="diet-reviews" title={title}>
      <PageHeader title={title} className="mb-4" />
      {body}
    </AdminShell>
  );
  const { permissionKeys, csrfToken } = gate.session;
  if (!permissionKeys.includes(VIEW_PERMISSION)) {
    return shell(
      <>
        <p className="text-fg-muted">
          {t('diet-review.no-access', { permission: VIEW_PERMISSION })}
        </p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('catalog.review.back-home')}
          </a>
        </p>
      </>,
    );
  }
  const [mode, vocabulary] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<Vocabulary>('catalog/food-vocabulary?locale=en'),
  ]);
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const names: FoodNames =
    vocabulary.kind === 'ok'
      ? {
          allergens: byCode(vocabulary.body.allergens),
          diets: { ...byCode(vocabulary.body.diets), ...byCode(vocabulary.body.computedDiets) },
        }
      : { allergens: {}, diets: {} };
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return shell(
    <DietReviewQueue
      paging={paging}
      accountId={gate.session.accountId}
      marketId={marketId}
      csrfToken={csrfToken}
      zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
      canApprove={permissionKeys.includes(APPROVE_PERMISSION)}
      names={names}
    />,
  );
}
