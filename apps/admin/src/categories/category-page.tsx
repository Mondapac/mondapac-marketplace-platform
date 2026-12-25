'use client';

import {
  Badge,
  BackLink,
  Banner,
  Button,
  DetailSkeleton,
  EmptyState,
  LinkButton,
  LoadError,
  Menu,
  PageHeader,
  Switch,
  Tabs,
  tabIdOf,
  toast,
  useMediaQuery,
  WIDE_QUERY,
  type MenuItem,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import type { ChangesListContext } from '../shared/revision-history/changes-list.tsx';
import type {
  RevisionFocus,
  RevisionHistoryView,
} from '../shared/revision-history/revision-history.tsx';
import { useEditorLeave } from '../shared/form-save-bar.tsx';
import { AttributeLinksTab } from './attribute-links-tab.tsx';
import { moreEntries, type MoreKind } from './category-more.ts';
import { CategoryAgeRulesSection } from './category-age-rules.tsx';
import { CategoryAllergenPresetSection } from './category-allergen-preset.tsx';
import {
  ChangeSlugDialog,
  ConfirmCategoryDialog,
  CreateCategoryDialog,
} from './category-dialogs.tsx';
import { CategoryTaxRuleSection } from './category-tax-rule.tsx';
import { CategoryDetailsPanel } from './category-page-details.tsx';
import { CategoryProblemBanner } from './category-problem.tsx';
import { ProductsTab } from './category-details.tsx';
import { CategoryRevisions } from './category-revisions.tsx';
import { formOf, sameForm, type EditForm } from './edit-model.ts';
import { MoveProductsDialog } from './move-products-dialog.tsx';
import { RestructureDialog } from './restructure-dialog.tsx';
import { directionOf, indexOf } from './tree-model.ts';
import {
  API_CATEGORIES,
  CATEGORIES_PATH,
  CATEGORY_TAB_HELP,
  PAGE_TABS,
  type CategoryStatus,
  type DetailBody,
  type PageTab,
  type TreeBody,
  type WriteWrap,
} from './types.ts';
import { useCategoryCall } from './use-category-call.ts';

type Load = 'loading' | 'ready' | 'failed' | 'missing';
type Open = 'add-child' | 'hide' | 'slug' | MoreKind | null;

const STATUS_TONE: Record<CategoryStatus, 'success' | 'neutral' | 'attention'> = {
  active: 'success',
  hidden: 'neutral',
  merged: 'attention',
  archived: 'neutral',
};

/**
 * One category as a page, in the pattern of the brand page: the name and state with "Shown to
 * buyers" (saved at once), View on site, Add subcategory and More in the header; five tabs below,
 * each with its own save rule. Details has the Save bar; a change that is not saved asks "Leave
 * without saving?" before another tab, another category, a menu action or a link is taken. A write
 * that is not the Save bar (the toggle, the image) reads the category again and keeps the typed
 * text, the tab and the language, so the next Save names the new version.
 */
export function CategoryPage({
  id,
  canEdit,
  canRestructure = false,
  canManageTax = false,
  csrfToken = '',
  historyList,
  initialTab = 'details',
  initialHistory,
  storefrontOrigin = null,
}: {
  readonly id: string;
  readonly canEdit: boolean;
  /** `catalog.category-tree.restructure`: Move, Merge and Archive. */
  readonly canRestructure?: boolean;
  /** `catalog.category-tax.manage`: the tax rule, and a move that changes inherited tax. */
  readonly canManageTax?: boolean;
  readonly csrfToken?: string;
  readonly historyList?: ChangesListContext;
  readonly initialTab?: PageTab;
  readonly initialHistory?: {
    readonly view: RevisionHistoryView;
    readonly focus: RevisionFocus | null;
  };
  /** The storefront's address, for View on site; null where it is not configured. */
  readonly storefrontOrigin?: string | null;
}) {
  const t = useTranslations('categories');
  const tp = useTranslations('categories.page');
  const tl = useTranslations('load');
  const router = useRouter();
  // From 640 px the header holds every button; below it View on site and Add subcategory move into More.
  const wide = useMediaQuery(WIDE_QUERY);
  const [load, setLoad] = useState<Load>('loading');
  const [body, setBody] = useState<DetailBody | null>(null);
  const [tree, setTree] = useState<TreeBody | null>(null);
  const [tab, setTab] = useState<PageTab>(initialTab);
  const [form, setForm] = useState<EditForm | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [active, setActive] = useState('');
  // Product rules and Attributes and filters keep their own rows; the page asks before they go.
  const [rulesDirty, setRulesDirty] = useState(false);
  const [taxDirty, setTaxDirty] = useState(false);
  const [linksDirty, setLinksDirty] = useState(false);
  const latest = useRef(0);
  const show = useCategoryCall(csrfToken);

  const fetchTree = useCallback(async () => {
    const result = await callApi<TreeBody>('GET', API_CATEGORIES);
    setTree(result.ok ? result.body : null);
  }, []);

  /**
   * Reads the category. The first read shows the skeleton; later ones change nothing on screen
   * but the data. `keepForm` leaves the typed text alone (a write that is not the Save bar); the
   * Save bar, Discard and Read again after a refusal pass `false` to start from what is saved.
   */
  const fetchDetail = useCallback(
    async (keepForm: boolean) => {
      const ticket = ++latest.current;
      const result = await callApi<DetailBody>('GET', `${API_CATEGORIES}/${id}`);
      if (ticket !== latest.current) return;
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        // A later read that fails leaves the page as it is.
        setLoad((was) =>
          was === 'ready' ? was : result.failure.status === 404 ? 'missing' : 'failed',
        );
        return;
      }
      setBody(result.body);
      setForm((was) => (keepForm && was !== null ? was : formOf(result.body.details)));
      setActive((was) => (was === '' ? (result.body.requiredLocales[0] ?? '') : was));
      setLoad('ready');
    },
    [id],
  );

  useEffect(() => {
    void fetchDetail(false);
    void fetchTree();
  }, [fetchDetail, fetchTree]);

  const saved = body === null ? null : formOf(body.details);
  const dirty = form !== null && saved !== null && !sameForm(form, saved);
  const editable =
    canEdit &&
    body !== null &&
    (body.category.status === 'active' || body.category.status === 'hidden');
  const leave = useEditorLeave(
    ((dirty || rulesDirty || linksDirty) && editable) || taxDirty,
    tp('page-name'),
  );

  if (load === 'loading') {
    return <DetailSkeleton label={t('details.loading')} slowLabel={tl('slow')} rows={4} />;
  }
  if (load === 'missing') return <EmptyState icon="layout" title={t('details.missing')} />;
  if (load === 'failed' || body === null || form === null || saved === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('details.load-error')}
        retryLabel={tl('retry')}
        onRetry={() => void fetchDetail(false)}
      />
    );
  }

  const { category } = body;
  const titleLocale = body.requiredLocales[0] ?? '';
  const title = category.names.find((entry) => entry.locale === titleLocale)?.name ?? category.slug;
  const rows = tree?.categories ?? [];
  const { children, byId } = indexOf(rows);
  const kids = children.get(category.id) ?? [];
  let descendants = 0;
  const walk = (parent: string): void => {
    for (const child of children.get(parent) ?? []) {
      if (child.status === 'active') descendants += 1;
      walk(child.id);
    }
  };
  walk(category.id);
  const nameOfId = (categoryId: string): string | undefined => {
    const found = byId.get(categoryId);
    return found === undefined
      ? undefined
      : (found.names.find((entry) => entry.locale === titleLocale)?.name ?? found.slug);
  };
  const parent = category.parentId === null ? undefined : byId.get(category.parentId);
  const parentName =
    parent === undefined
      ? ''
      : (parent.names.find((entry) => entry.locale === titleLocale)?.name ?? parent.slug);

  // A move that would lose the typed text asks first; what it ends in reads the data again.
  // The typed text stays only after the header toggle (Hide); a menu action asked first.
  const afterWrite = (note?: string, keep = false): void => {
    setOpen(null);
    if (note !== undefined) toast.success(note);
    void fetchDetail(keep);
    void fetchTree();
  };
  const choose = (next: PageTab) =>
    leave.confirm(() => {
      setForm(saved);
      setTab(next);
    });
  const ask = (next: Open) =>
    leave.confirm(() => {
      setForm(saved);
      setOpen(next);
    });

  const isActive = category.status === 'active';
  const isHidden = category.status === 'hidden';
  const readOnly = !editable;
  const hiddenParent = isHidden && parent !== undefined && parent.status !== 'active';
  const needsName = isHidden && body.missingLocales.length > 0;
  const toggleReason = hiddenParent ? 'parent' : needsName ? 'names' : null;

  async function showToBuyers() {
    const answer = await show.run<WriteWrap>('POST', `${API_CATEGORIES}/${id}/show`, {
      treeVersion: body?.treeVersion ?? 0,
    });
    if (answer.ok) {
      toast.success(t('toolbar.note-show'));
      void fetchDetail(true);
      void fetchTree();
    }
  }
  const onToggle = (next: boolean) => {
    if (next) void showToBuyers();
    else setOpen('hide');
  };

  const entries = moreEntries({
    status: category.status,
    canEdit,
    canRestructure,
    directProducts: category.counts.liveProductsDirect,
    liveProducts: category.counts.liveProducts,
    children: kids.length,
    actions: body.actions,
  });
  const moveProductsEntry = entries.find((entry) => entry.kind === 'move-products');
  const viewSite =
    isActive && storefrontOrigin !== null ? `${storefrontOrigin}/c/${category.slug}` : null;
  const narrowItems: MenuItem[] = wide
    ? []
    : [
        ...(viewSite === null
          ? []
          : [
              {
                id: 'view-site',
                label: tp('view-site'),
                onSelect: () => {
                  window.open(viewSite, '_blank', 'noopener,noreferrer');
                },
              },
            ]),
        ...(editable
          ? [
              {
                id: 'add-child',
                label: tp('add-child'),
                disabled: tree === null,
                onSelect: () => ask('add-child'),
              },
            ]
          : []),
      ];
  const items: MenuItem[] = [
    ...narrowItems,
    ...entries.map((entry) => ({
      id: entry.kind,
      label: tp(`more.${entry.kind}`),
      tone: entry.tone,
      disabled: entry.disabled,
      ...(entry.disabled && entry.reason !== null
        ? { reason: tp(`more-reason.${entry.reason}`, { count: kids.length, ...entry.values }) }
        : {}),
      onSelect: () => ask(entry.kind),
    })),
  ];

  const ready = tree !== null;
  const actions = (
    <>
      {isActive || isHidden ? (
        <div className="flex items-center gap-2">
          <div className="flex flex-col">
            <span id="category-shown-label" className="text-sm font-medium">
              {tp('shown')}
            </span>
            <span className="text-xs text-fg-muted">{tp('saves-at-once')}</span>
          </div>
          <Switch
            aria-labelledby="category-shown-label"
            checked={isActive}
            disabled={!editable || show.pending || (!isActive && toggleReason !== null)}
            onCheckedChange={onToggle}
          />
          <span aria-hidden="true" className="w-6 text-sm text-fg-muted">
            {isActive ? tp('on') : tp('off')}
          </span>
        </div>
      ) : null}
      {wide && viewSite !== null ? (
        <LinkButton variant="secondary" href={viewSite} target="_blank" rel="noreferrer">
          {tp('view-site')}
        </LinkButton>
      ) : null}
      {wide && editable ? (
        <Button variant="secondary" disabled={!ready} onClick={() => ask('add-child')}>
          {tp('add-child')}
        </Button>
      ) : null}
      {items.length > 0 ? <Menu label={tp('more-label', { name: title })} items={items} /> : null}
    </>
  );

  const marked = (value: PageTab): boolean =>
    (value === 'details' && dirty) ||
    (value === 'product-rules' && (rulesDirty || taxDirty)) ||
    (value === 'attribute-links' && linksDirty);
  const tabs = PAGE_TABS.map((value) => ({
    id: value,
    label: tp(`tab.${value}`) + (marked(value) ? ' •' : ''),
    ...(marked(value) ? { srHint: tp('tab-unsaved') } : {}),
    help: CATEGORY_TAB_HELP[value],
  }));
  const target = category.mergedIntoId === null ? undefined : byId.get(category.mergedIntoId);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-start gap-1">
        {/* Back to the tree with this category picked: its branch opens and its row is in view. */}
        <BackLink href={`${CATEGORIES_PATH}?c=${category.id}`} label={t('back')} />
        <PageHeader
          title={<span dir={directionOf(titleLocale)}>{title}</span>}
          badges={
            <Badge tone={STATUS_TONE[category.status]}>{t(`status.${category.status}`)}</Badge>
          }
          actions={actions}
          className="w-full"
        />
        {body.path.length > 1 ? (
          <p className="m-0 text-sm text-fg-muted">
            {body.path.map((entry) => entry.name ?? entry.slug).join(' › ')}
          </p>
        ) : null}
      </div>
      {canEdit ? null : <Banner tone="info">{t('view-only')}</Banner>}
      {category.status === 'merged' ? (
        <Banner tone="info">
          {category.mergedIntoId === null || target === undefined
            ? tp('merged')
            : tp('merged-into', {
                name:
                  target.names.find((entry) => entry.locale === titleLocale)?.name ?? target.slug,
              })}
          {category.mergedIntoId === null ? null : (
            <>
              {' '}
              <a
                className="font-medium text-link underline"
                href={`${CATEGORIES_PATH}/${category.mergedIntoId}`}
              >
                {tp('open-target')}
              </a>
            </>
          )}
        </Banner>
      ) : null}
      {category.status === 'archived' ? <Banner tone="info">{tp('archived')}</Banner> : null}
      {hiddenParent && parent !== undefined ? (
        <Banner tone="attention">
          {tp('parent-hidden', { name: parentName })}{' '}
          <a className="font-medium text-link underline" href={`${CATEGORIES_PATH}/${parent.id}`}>
            {tp('show-parent', { name: parentName })}
          </a>
        </Banner>
      ) : null}
      {needsName && !hiddenParent ? (
        <Banner tone="attention">
          {tp('names-missing', { locales: body.missingLocales.join(', ') })}
        </Banner>
      ) : null}
      <CategoryProblemBanner problem={show.problem} />
      {show.problem?.reload === true ? (
        <div>
          <Button variant="secondary" onClick={() => void fetchDetail(true)}>
            {t('toolbar.reload')}
          </Button>
        </div>
      ) : null}
      <Tabs
        label={t('details.tabs')}
        items={tabs}
        activeId={tab}
        panelId="category-page"
        onSelect={(value) => choose(value as PageTab)}
      />
      <div role="tabpanel" id="category-page" aria-labelledby={tabIdOf('category-page', tab)}>
        {tab === 'details' ? (
          <CategoryDetailsPanel
            body={body}
            form={form}
            saved={saved}
            dirty={dirty}
            readOnly={readOnly}
            canEdit={canEdit}
            csrfToken={csrfToken}
            supportedLocales={tree?.supportedLocales ?? body.requiredLocales}
            active={active}
            onActive={setActive}
            onForm={setForm}
            onChangeSlug={() => ask('slug')}
            onSaved={() => {
              toast.success(t('toolbar.note-edit'));
              void fetchDetail(false);
              void fetchTree();
            }}
            onReload={(keep) => void fetchDetail(keep)}
            onImage={(note) => {
              if (note !== undefined) toast.success(note);
              void fetchDetail(true);
            }}
          />
        ) : null}
        {tab === 'attribute-links' ? (
          <AttributeLinksTab
            categoryId={id}
            canEdit={editable}
            csrfToken={csrfToken}
            direct
            onDirty={setLinksDirty}
            categoryName={nameOfId}
          />
        ) : null}
        {tab === 'product-rules' ? (
          <div className="flex flex-col gap-6">
            <CategoryTaxRuleSection
              category={category}
              treeVersion={body.treeVersion}
              canManage={canManageTax}
              csrfToken={csrfToken}
              onDirty={setTaxDirty}
              onSaved={() => {
                void fetchDetail(true);
                void fetchTree();
              }}
              categoryName={nameOfId}
            />
            <CategoryAgeRulesSection category={category} canEdit={canEdit} csrfToken={csrfToken} />
            <CategoryAllergenPresetSection
              category={category}
              canEdit={canEdit}
              csrfToken={csrfToken}
              onDirty={setRulesDirty}
              categoryName={nameOfId}
            />
          </div>
        ) : null}
        {tab === 'products' ? (
          <ProductsTab
            body={body}
            viewProducts={`/catalog/products?categoryId=${category.id}`}
            {...(canRestructure && entries.some((entry) => entry.kind === 'move-products')
              ? {
                  moveProducts: {
                    disabled: moveProductsEntry?.disabled === true,
                    reason:
                      moveProductsEntry?.disabled === true && moveProductsEntry.reason !== null
                        ? tp(`more-reason.${moveProductsEntry.reason}`, {
                            count: kids.length,
                            ...moveProductsEntry.values,
                          })
                        : null,
                    onClick: () => ask('move-products'),
                  },
                }
              : {})}
          />
        ) : null}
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
      {leave.dialog}
      {open === 'add-child' && tree !== null ? (
        <CreateCategoryDialog
          reviewed={body.review?.reviewed === true}
          parent={category.id}
          parentName={title}
          treeVersion={body.treeVersion}
          supportedLocales={tree.supportedLocales}
          requiredLocales={body.requiredLocales}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onCreated={(newId) => router.push(`${CATEGORIES_PATH}/${newId}`)}
          onReload={() => afterWrite()}
        />
      ) : null}
      {open === 'hide' ? (
        <ConfirmCategoryDialog
          kind="hide"
          body={body}
          name={title}
          descendants={descendants}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() => afterWrite(t('toolbar.note-hide'), true)}
          onReload={() => afterWrite(undefined, true)}
        />
      ) : null}
      {open === 'discard' ? (
        <ConfirmCategoryDialog
          kind="discard"
          body={body}
          name={title}
          descendants={descendants}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() =>
            // A discarded category has no page left: go to its parent, or the tree.
            router.push(
              category.parentId === null
                ? CATEGORIES_PATH
                : `${CATEGORIES_PATH}/${category.parentId}`,
            )
          }
          onReload={() => afterWrite()}
        />
      ) : null}
      {open === 'slug' ? (
        <ChangeSlugDialog
          body={body}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onSaved={() => afterWrite(t('toolbar.note-slug'))}
          onReload={() => afterWrite()}
        />
      ) : null}
      {open === 'move-products' && tree !== null ? (
        <MoveProductsDialog
          reviewed={body.review?.reviewed === true}
          categoryId={category.id}
          name={title}
          rows={rows}
          locale={tree.defaultLocale}
          csrfToken={csrfToken}
          onClose={(started) =>
            started ? afterWrite(t('toolbar.note-move-products')) : setOpen(null)
          }
          onReload={() => afterWrite()}
        />
      ) : null}
      {(open === 'move' || open === 'merge' || open === 'archive') && tree !== null ? (
        <RestructureDialog
          kind={open}
          body={body}
          name={title}
          rows={rows}
          locale={tree.defaultLocale}
          maxDepth={tree.maxDepth}
          canManageTax={canManageTax}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() => afterWrite(t(`toolbar.note-${open}`))}
          onReload={() => afterWrite()}
        />
      ) : null}
    </div>
  );
}
