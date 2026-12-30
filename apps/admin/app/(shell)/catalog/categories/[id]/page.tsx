import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CategoryPage as CategoryPageBody } from '../../../../../src/categories/category-page.tsx';
import {
  PAGE_TABS,
  EDIT_PERMISSION,
  READ_PERMISSION,
  RESTRUCTURE_PERMISSION,
  TAX_PERMISSION,
  type PageTab,
} from '../../../../../src/categories/types.ts';
import {
  REVISION_GROUP_NAMES,
  type RevisionGroupName,
} from '../../../../../src/shared/revision-history/types.ts';
import { CommissionEffects } from '../../../../../src/categories/commission-effect.tsx';
import { COMMISSION_VIEW_PERMISSION } from '../../../../../src/commission-settings/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

type Search = Readonly<Record<string, string | readonly string[] | undefined>>;
const one = (value: string | readonly string[] | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * The tab and History view an address asks for: `?tab=history&view=changes&revision=3&group=added`
 * (the pane beside the tree links here for Changes and "Show all"). Anything else is ignored.
 */
function openingOf(search: Search) {
  const tab = one(search['tab']);
  const initialTab = (PAGE_TABS as readonly string[]).includes(tab ?? '')
    ? (tab as PageTab)
    : undefined;
  if (initialTab !== 'history') return { initialTab };
  const view = one(search['view']) === 'changes' ? 'changes' : 'timeline';
  const revision = one(search['revision']);
  const group = one(search['group']);
  const focus =
    revision !== undefined &&
    /^[1-9][0-9]{0,8}$/.test(revision) &&
    (REVISION_GROUP_NAMES as readonly string[]).includes(group ?? '')
      ? { revision: Number(revision), group: group as RevisionGroupName }
      : null;
  return { initialTab, initialHistory: { view, focus } } as const;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('categories.title') };
}

export default async function CategoryPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly id: string }>;
  readonly searchParams?: Promise<Search>;
}) {
  const { id } = await params;
  const opening = openingOf((await searchParams) ?? {});
  if (!UUID.test(id)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('categories.title');
  const { permissionKeys, csrfToken } = gate.session;
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={gate.session} activeId="categories" title={title}>
      <PageHeader title={title} className="mb-4" />
      {permissionKeys.includes(READ_PERMISSION) ? (
        <CommissionEffects mayView={permissionKeys.includes(COMMISSION_VIEW_PERMISSION)}>
          <CategoryPageBody
            id={id}
            canEdit={permissionKeys.includes(EDIT_PERMISSION)}
            canRestructure={permissionKeys.includes(RESTRUCTURE_PERMISSION)}
            canManageTax={permissionKeys.includes(TAX_PERMISSION)}
            csrfToken={csrfToken}
            storefrontOrigin={panelConfig().storefrontOrigin ?? null}
            historyList={{ paging, accountId: gate.session.accountId, marketId, csrfToken }}
            {...(opening.initialTab === undefined ? {} : { initialTab: opening.initialTab })}
            {...('initialHistory' in opening ? { initialHistory: opening.initialHistory } : {})}
          />
        </CommissionEffects>
      ) : (
        <p className="text-fg-muted">{t('categories.no-access')}</p>
      )}
    </AdminShell>
  );
}
