'use client';

import {
  Badge,
  Banner,
  Button,
  EmptyState,
  LinkButton,
  LoadError,
  Tabs,
  DetailSkeleton,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { AttributeLinksTab } from './attribute-links-tab.tsx';
import type { ChangesListContext } from '../shared/revision-history/changes-list.tsx';
import type {
  RevisionFocus,
  RevisionHistoryView,
} from '../shared/revision-history/revision-history.tsx';
import { CategoryAgeRulesSection } from './category-age-rules.tsx';
import { CategoryAllergenPresetSection } from './category-allergen-preset.tsx';
import { CategoryImageSection } from './category-image.tsx';
import { CategoryRevisions } from './category-revisions.tsx';
import { CategoryToolbar } from './category-toolbar.tsx';
import { directionOf, indexOf } from './tree-model.ts';
import {
  API_CATEGORIES,
  CATEGORY_TAB_HELP,
  DETAIL_TABS,
  type CategoryStatus,
  type DetailBody,
  type DetailTab,
  type ImpactBody,
  type TreeBody,
} from './types.ts';

type Load = 'loading' | 'ready' | 'failed' | 'missing';

const STATUS_TONE: Record<CategoryStatus, 'success' | 'neutral' | 'attention'> = {
  active: 'success',
  hidden: 'neutral',
  merged: 'attention',
  archived: 'neutral',
};

/** A count, "at least" when the API stopped counting at its time bound. */
function useCount(complete: boolean) {
  const t = useTranslations('categories');
  // "at least 0" says nothing a plain 0 does not.
  return (n: number) => (complete || n === 0 ? String(n) : t('at-least', { n }));
}

/**
 * One category: its path, names, status and counts (Details), the products and Offers a change
 * would reach (Products) and its revisions (History). Read only. A category that is gone, or that
 * belongs to another Market, reads as "not found" and nothing more.
 */
export function CategoryDetails({
  id,
  tree,
  canEdit = false,
  canRestructure = false,
  csrfToken = '',
  onChanged,
  onCreated,
  historyList,
  initialTab = 'details',
  initialHistory,
}: {
  readonly id: string;
  /** The tree the page shows: with it (and the permission) the category can be changed here. */
  readonly tree?: TreeBody | null;
  readonly canEdit?: boolean;
  /** `catalog.category-tree.restructure`: shows Move, Merge and Archive. */
  readonly canRestructure?: boolean;
  readonly csrfToken?: string;
  /** A change was saved: the owner reads the tree again and remounts this view. */
  readonly onChanged?: (note?: string, focusId?: string) => void;
  readonly onCreated?: (id: string, parentId: string) => void;
  /**
   * What the History tab's Changes super list needs (the Market's paging, the session). Given on
   * the category's own page; without it (the pane beside the tree) Changes opens that page.
   */
  readonly historyList?: ChangesListContext;
  /** The tab shown first (the page's `?tab=`). */
  readonly initialTab?: DetailTab;
  /** The History view and the revision it opens on (the page's `?view=&revision=&group=`). */
  readonly initialHistory?: {
    readonly view: RevisionHistoryView;
    readonly focus: RevisionFocus | null;
  };
}) {
  const t = useTranslations('categories');
  const tl = useTranslations('load');
  const [tab, setTab] = useState<DetailTab>(initialTab);
  const [load, setLoad] = useState<Load>('loading');
  const [body, setBody] = useState<DetailBody | null>(null);
  const latest = useRef(0);

  const fetchDetail = useCallback(async () => {
    const ticket = ++latest.current;
    setLoad('loading');
    const result = await callApi<DetailBody>('GET', `${API_CATEGORIES}/${id}`);
    if (ticket !== latest.current) return;
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setBody(null);
      setLoad(result.failure.status === 404 ? 'missing' : 'failed');
      return;
    }
    setBody(result.body);
    setLoad('ready');
  }, [id]);

  useEffect(() => {
    setTab(initialTab);
    void fetchDetail();
  }, [fetchDetail, initialTab]);

  if (load === 'loading') {
    return <DetailSkeleton label={t('details.loading')} slowLabel={tl('slow')} rows={4} />;
  }
  if (load === 'missing') return <EmptyState icon="layout" title={t('details.missing')} />;
  if (load === 'failed' || body === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('details.load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchDetail()}
      />
    );
  }

  const { category } = body;
  // The first required locale is the Market's default: the title is the name in it.
  const titleLocale = body.requiredLocales[0] ?? '';
  const title = category.names.find((entry) => entry.locale === titleLocale)?.name ?? category.slug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <h2 dir={directionOf(titleLocale)} className="text-xl font-semibold">
          {title}
        </h2>
        <p className="text-sm text-fg-muted">
          {body.path.map((entry) => entry.name ?? entry.slug).join(' › ')}
        </p>
      </div>
      {tree !== undefined && tree !== null ? (
        <ToolbarFor
          body={body}
          tree={tree}
          canEdit={canEdit && onChanged !== undefined && onCreated !== undefined}
          canRestructure={canRestructure && onChanged !== undefined}
          csrfToken={csrfToken}
          title={title}
          onChanged={onChanged ?? noop}
          onCreated={onCreated ?? noop}
        />
      ) : null}
      <Tabs
        label={t('details.tabs')}
        items={DETAIL_TABS.map((value) => ({
          id: value,
          label: t(`details.tab.${value}`),
          help: CATEGORY_TAB_HELP[value],
        }))}
        activeId={tab}
        onSelect={(value) => setTab(value as DetailTab)}
      />
      {tab === 'details' ? (
        <DetailsTab
          body={body}
          canEdit={canEdit && onChanged !== undefined}
          csrfToken={csrfToken}
          onChanged={onChanged ?? noop}
        />
      ) : null}
      {tab === 'attribute-links' ? (
        <AttributeLinksTab
          categoryId={id}
          canEdit={canEdit && onChanged !== undefined}
          csrfToken={csrfToken}
        />
      ) : null}
      {tab === 'products' ? <ProductsTab body={body} /> : null}
      {tab === 'history' ? (
        <CategoryRevisions
          categoryId={id}
          {...(historyList === undefined ? {} : { list: historyList })}
          {...(initialHistory === undefined
            ? {}
            : { initialView: initialHistory.view, initialFocus: initialHistory.focus })}
        />
      ) : null}
    </div>
  );
}

function ToolbarFor({
  body,
  tree,
  canEdit,
  canRestructure,
  csrfToken,
  title,
  onChanged,
  onCreated,
}: {
  readonly body: DetailBody;
  readonly tree: TreeBody;
  readonly canEdit: boolean;
  readonly canRestructure: boolean;
  readonly csrfToken: string;
  readonly title: string;
  readonly onChanged: (note?: string, focusId?: string) => void;
  readonly onCreated: (id: string, parentId: string) => void;
}) {
  const { category } = body;
  const { children } = indexOf(tree.categories);
  const siblings = children.get(category.parentId) ?? [];
  // Hide reaches only the descendants that are active (the API's rule); a child of any status
  // still stops a Discard.
  let descendants = 0;
  const walk = (parent: string): void => {
    for (const child of children.get(parent) ?? []) {
      if (child.status === 'active') descendants += 1;
      walk(child.id);
    }
  };
  walk(category.id);
  const hasChildren = (children.get(category.id) ?? []).length > 0;
  return (
    <CategoryToolbar
      body={body}
      canEdit={canEdit}
      canRestructure={canRestructure}
      rows={tree.categories}
      defaultLocale={tree.defaultLocale}
      csrfToken={csrfToken}
      supportedLocales={tree.supportedLocales}
      firstSibling={siblings[0]?.id === category.id}
      lastSibling={siblings[siblings.length - 1]?.id === category.id}
      hasChildren={hasChildren}
      descendants={descendants}
      title={title}
      onChanged={onChanged}
      onCreated={onCreated}
    />
  );
}

const noop = (): void => undefined;

function Row({ term, children }: { readonly term: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-2">
      <dt className="text-sm text-fg-muted">{term}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}

function DetailsTab({
  body,
  canEdit,
  csrfToken,
  onChanged,
}: {
  readonly body: DetailBody;
  readonly canEdit: boolean;
  readonly csrfToken: string;
  readonly onChanged: (note?: string, focusId?: string) => void;
}) {
  const t = useTranslations('categories');
  const { category } = body;
  const count = useCount(body.complete);
  const nameOfLocale = new Map(category.names.map((entry) => [entry.locale, entry.name]));
  const locales = [
    ...body.requiredLocales,
    ...category.names.map((entry) => entry.locale).filter((l) => !body.requiredLocales.includes(l)),
  ];
  return (
    <div className="flex flex-col gap-3">
      {body.missingLocales.length > 0 ? (
        <Banner tone="attention">
          {t('details.missing-locales', { locales: body.missingLocales.join(', ') })}
        </Banner>
      ) : null}
      <dl className="m-0">
        <Row term={t('details.status')}>
          <Badge tone={STATUS_TONE[category.status]}>{t(`status.${category.status}`)}</Badge>
        </Row>
        <Row term={t('details.slug')}>
          <code>{category.slug}</code>
        </Row>
        {locales.map((code) => (
          <Row key={code} term={t('details.name-in', { locale: code })}>
            {nameOfLocale.has(code) ? (
              <span dir={directionOf(code)}>{nameOfLocale.get(code)}</span>
            ) : (
              <span className="text-fg-muted">{t('details.name-missing')}</span>
            )}
          </Row>
        ))}
        <Row term={t('details.in-menu')}>
          {body.details.showInMenu ? t('details.yes') : t('details.no')}
        </Row>
        <Row term={t('details.seo-title')}>
          {body.details.seo.title ?? <span className="text-fg-muted">{t('details.not-set')}</span>}
        </Row>
        <Row term={t('details.live-products')}>{count(category.counts.liveProducts)}</Row>
        <Row term={t('details.live-products-direct')}>
          {count(category.counts.liveProductsDirect)}
        </Row>
        <Row term={t('details.offers')}>{count(category.counts.offers)}</Row>
        <Row term={t('details.version')}>{category.version}</Row>
      </dl>
      <CategoryImageSection
        body={body}
        canEdit={canEdit}
        csrfToken={csrfToken}
        onChanged={(note) => onChanged(note, category.id)}
      />
      <CategoryAgeRulesSection category={category} canEdit={canEdit} csrfToken={csrfToken} />
      <CategoryAllergenPresetSection category={category} canEdit={canEdit} csrfToken={csrfToken} />
    </div>
  );
}

export function ProductsTab({
  body,
  viewProducts,
  moveProducts,
}: {
  readonly body: DetailBody;
  /** The products list filtered by this category (the category's own page). */
  readonly viewProducts?: string;
  /** Move its products…, beside the products themselves, off with the reason when it cannot run. */
  readonly moveProducts?: {
    readonly disabled: boolean;
    readonly reason: string | null;
    readonly onClick: () => void;
  };
}) {
  const t = useTranslations('categories');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [impact, setImpact] = useState<ImpactBody | null>(null);
  const id = body.category.id;

  const fetchImpact = useCallback(async () => {
    setLoad('loading');
    const result = await callApi<ImpactBody>(
      'GET',
      `${API_CATEGORIES}/${id}/impact?action=archive`,
    );
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setLoad('failed');
      return;
    }
    setImpact(result.body);
    setLoad('ready');
  }, [id]);

  useEffect(() => {
    void fetchImpact();
  }, [fetchImpact]);

  const count = useCount(impact?.complete ?? true);
  if (load === 'loading') {
    return (
      <DetailSkeleton
        label={t('details.loading')}
        slowLabel={tl('slow')}
        rows={6}
        title={false}
        framed={false}
      />
    );
  }
  if (load === 'failed' || impact === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('products.load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchImpact()}
      />
    );
  }
  if (impact.products === 0) {
    return (
      <div className="flex flex-col gap-3">
        <EmptyState icon="package" title={t('products.empty')} />
        <ProductActions viewProducts={viewProducts} moveProducts={moveProducts} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{t('products.intro')}</p>
      <dl className="m-0">
        <Row term={t('products.products')}>{count(impact.products)}</Row>
        <Row term={t('products.direct')}>{count(impact.directProducts)}</Row>
        <Row term={t('products.offers')}>{count(impact.offers)}</Row>
        <Row term={t('products.listed')}>{count(impact.listedOffers)}</Row>
        <Row term={t('products.tagged')}>{count(impact.offersWithActiveTag)}</Row>
        <Row term={t('products.descendants')}>{impact.descendants}</Row>
      </dl>
      <ProductActions viewProducts={viewProducts} moveProducts={moveProducts} />
    </div>
  );
}

function ProductActions({
  viewProducts,
  moveProducts,
}: {
  readonly viewProducts: string | undefined;
  readonly moveProducts:
    | {
        readonly disabled: boolean;
        readonly reason: string | null;
        readonly onClick: () => void;
      }
    | undefined;
}) {
  const t = useTranslations('categories.products');
  if (viewProducts === undefined && moveProducts === undefined) return null;
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-start gap-3">
        {viewProducts === undefined ? null : (
          <LinkButton variant="secondary" href={viewProducts}>
            {t('view')}
          </LinkButton>
        )}
        {moveProducts === undefined ? null : (
          <div className="flex flex-col gap-1">
            <Button
              variant="secondary"
              disabled={moveProducts.disabled}
              {...(moveProducts.reason === null
                ? {}
                : { 'aria-describedby': 'move-products-reason' })}
              onClick={moveProducts.onClick}
            >
              {t('move')}
            </Button>
            {moveProducts.reason === null ? null : (
              <span id="move-products-reason" className="text-sm text-fg-muted">
                {moveProducts.reason}
              </span>
            )}
          </div>
        )}
      </div>
      {viewProducts === undefined ? null : (
        <p className="m-0 text-sm text-fg-muted">{t('view-note')}</p>
      )}
    </div>
  );
}
