'use client';

import {
  Badge,
  Button,
  DetailSkeleton,
  EmptyState,
  LinkButton,
  LoadError,
  Menu,
  Switch,
  type MenuItem,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { moreEntries, type MoreKind } from './category-more.ts';
import {
  ChangeSlugDialog,
  ConfirmCategoryDialog,
  CreateCategoryDialog,
} from './category-dialogs.tsx';
import { CategoryProblemBanner } from './category-problem.tsx';
import { MoveProductsDialog } from './move-products-dialog.tsx';
import { RestructureDialog } from './restructure-dialog.tsx';
import { indexOf, nameOf } from './tree-model.ts';
import {
  API_CATEGORIES,
  CATEGORIES_PATH,
  type CategoryStatus,
  type DetailBody,
  type TreeBody,
  type WriteWrap,
} from './types.ts';
import { useCategoryCall } from './use-category-call.ts';
import { languageName, listText, partsText } from '../shared/intl.ts';

type Load = 'loading' | 'ready' | 'failed' | 'missing';
type Open = 'add-child' | 'hide' | MoreKind | 'move' | 'merge' | 'archive' | null;

const STATUS_TONE: Record<CategoryStatus, 'success' | 'neutral' | 'attention'> = {
  active: 'success',
  hidden: 'neutral',
  merged: 'attention',
  archived: 'neutral',
};

/** One thing a category still needs, with the page and tab that fixes it. */
export interface FinishItem {
  readonly key: 'image' | 'names' | 'attribute-set';
  readonly values?: Readonly<Record<string, string>>;
  /** The tab of the category's own page that holds the field. */
  readonly tab: 'details' | 'attribute-links';
}

/**
 * What a category still lacks, in the order it is worth fixing: a name in a required language
 * (the category cannot be shown without it), the image, the attribute set. An archived or merged
 * category is finished by definition, so it lists nothing.
 */
export function finishItems(body: DetailBody, pageLocale: string): readonly FinishItem[] {
  const { category } = body;
  if (category.status === 'merged' || category.status === 'archived') return [];
  const out: FinishItem[] = [];
  if (body.missingLocales.length > 0) {
    out.push({
      key: 'names',
      values: {
        locales: listText(
          body.missingLocales.map((tag) => languageName(tag, pageLocale)),
          pageLocale,
        ),
      },
      tab: 'details',
    });
  }
  if (body.details.imageId === null) out.push({ key: 'image', tab: 'details' });
  if (category.featureSetId === null) out.push({ key: 'attribute-set', tab: 'attribute-links' });
  return out;
}

/**
 * The pane beside the tree: enough to recognise the category and the buttons that matter, and
 * nothing to type, so there is no change to lose. Editing is the category's own page. The toggle
 * saves at once; every other action opens its dialog, as on that page.
 */
export function CategorySummary({
  id,
  tree,
  canEdit,
  canRestructure = false,
  canManageTax = false,
  csrfToken = '',
  storefrontOrigin = null,
  onChanged,
  onCreated,
}: {
  readonly id: string;
  readonly tree: TreeBody;
  readonly canEdit: boolean;
  /** `catalog.category-tree.restructure`: Move, Merge and Archive. */
  readonly canRestructure?: boolean;
  /** `catalog.category-tax.manage`: a move that changes inherited tax. */
  readonly canManageTax?: boolean;
  readonly csrfToken?: string;
  /** The storefront's address, for View on site; null where it is not configured. */
  readonly storefrontOrigin?: string | null;
  /** A write is done: the owner reads the tree again and remounts the pane. */
  readonly onChanged: (
    note?: string,
    focusId?: string,
    open?: { readonly id: string; readonly name: string },
  ) => void;
  readonly onCreated: (id: string, parentId: string) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('categories');
  const ts = useTranslations('categories.summary');
  const tp = useTranslations('categories.page');
  const tl = useTranslations('load');
  const [load, setLoad] = useState<Load>('loading');
  const [body, setBody] = useState<DetailBody | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const latest = useRef(0);
  const show = useCategoryCall(csrfToken);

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
    void fetchDetail();
  }, [fetchDetail]);

  if (load === 'loading') {
    return <DetailSkeleton label={t('details.loading')} slowLabel={tl('slow')} rows={4} />;
  }
  if (load === 'missing') return <EmptyState icon="layout" title={ts('missing')} />;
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
  const { byId, children } = indexOf(tree.categories);
  const kids = children.get(category.id) ?? [];
  const title = nameOf(category, pageLocale);
  let descendants = 0;
  const walk = (parent: string): void => {
    for (const child of children.get(parent) ?? []) {
      if (child.status === 'active') descendants += 1;
      walk(child.id);
    }
  };
  walk(category.id);
  const parent = category.parentId === null ? undefined : byId.get(category.parentId);
  const isActive = category.status === 'active';
  const isHidden = category.status === 'hidden';
  const editable = canEdit && (isActive || isHidden);
  const hiddenParent = isHidden && parent !== undefined && parent.status !== 'active';
  const needsName = isHidden && body.missingLocales.length > 0;
  const toggleReason = hiddenParent ? 'parent' : needsName ? 'names' : null;
  const pagePath = `${CATEGORIES_PATH}/${category.id}`;
  const viewSite =
    isActive && storefrontOrigin !== null ? `${storefrontOrigin}/c/${category.slug}` : null;
  const named = category.names.map((entry) => languageName(entry.locale, pageLocale));
  const fromName =
    category.featureSetFromCategoryId === null
      ? null
      : (() => {
          const owner = byId.get(category.featureSetFromCategoryId);
          return owner === undefined ? null : nameOf(owner, pageLocale);
        })();
  const finish = finishItems(body, pageLocale);

  const done = (
    note?: string,
    focusId?: string,
    open?: { readonly id: string; readonly name: string },
  ) => {
    setOpen(null);
    onChanged(note, focusId ?? category.id, open);
  };

  async function showToBuyers() {
    const answer = await show.run<WriteWrap>('POST', `${API_CATEGORIES}/${id}/show`, {
      treeVersion: body?.treeVersion ?? 0,
    });
    if (answer.ok) onChanged(t('toolbar.note-show'), id);
  }

  const entries = moreEntries({
    status: category.status,
    canEdit,
    canRestructure,
    directProducts: category.counts.liveProductsDirect,
    liveProducts: category.counts.liveProducts,
    children: kids.length,
    actions: body.actions,
  });
  const items: MenuItem[] = entries.map((entry) => ({
    id: entry.kind,
    label: tp(`more.${entry.kind}`),
    tone: entry.tone,
    disabled: entry.disabled,
    ...(entry.disabled && entry.reason !== null
      ? { reason: tp(`more-reason.${entry.reason}`, { count: kids.length, ...entry.values }) }
      : {}),
    onSelect: () => setOpen(entry.kind),
  }));
  const count = (n: number) => (tree.complete || n === 0 ? String(n) : t('at-least', { n }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <h2 dir="auto" className="min-w-0 break-words text-xl font-semibold">
            {title}
          </h2>
          <Badge tone={STATUS_TONE[category.status]}>{t(`status.${category.status}`)}</Badge>
        </div>
        {body.path.length > 1 ? (
          <p className="m-0 text-sm text-fg-muted">
            {partsText(
              body.path.map((entry) => entry.name ?? entry.slug),
              pageLocale,
              ' › ',
            )}
          </p>
        ) : null}
      </div>

      <CategoryProblemBanner problem={show.problem} />
      {show.problem?.reload === true ? (
        <div>
          <Button variant="secondary" onClick={() => onChanged(undefined, id)}>
            {t('toolbar.reload')}
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={ts('actions')}>
        <LinkButton variant="primary" href={pagePath}>
          {ts('edit')}
        </LinkButton>
        {editable ? (
          <Button variant="secondary" onClick={() => setOpen('add-child')}>
            {tp('add-child')}
          </Button>
        ) : null}
        {items.length > 0 ? <Menu label={tp('more-label', { name: title })} items={items} /> : null}
      </div>

      {isActive || isHidden ? (
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <div className="flex flex-col">
              <span id="summary-shown-label" className="text-sm font-medium">
                {tp('shown')}
              </span>
              <span className="text-xs text-fg-muted">{tp('saves-at-once')}</span>
            </div>
            <Switch
              aria-labelledby="summary-shown-label"
              checked={isActive}
              disabled={!editable || show.pending || (!isActive && toggleReason !== null)}
              onCheckedChange={(next) => (next ? void showToBuyers() : setOpen('hide'))}
            />
            <span aria-hidden="true" className="w-6 text-sm text-fg-muted">
              {isActive ? tp('on') : tp('off')}
            </span>
          </div>
          {toggleReason === 'parent' && parent !== undefined ? (
            <p className="m-0 text-sm text-fg-muted">
              {tp('parent-hidden', { name: nameOf(parent, pageLocale) })}
            </p>
          ) : null}
          {toggleReason === 'names' && !hiddenParent ? (
            <p className="m-0 text-sm text-fg-muted">
              {tp('names-missing', { locales: listText(body.missingLocales, pageLocale) })}
            </p>
          ) : null}
        </div>
      ) : null}

      <dl className="m-0">
        <Fact term={ts('url-name')}>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <code>/c/{category.slug}</code>
            {viewSite === null ? null : (
              <a
                className="font-medium text-link underline"
                href={viewSite}
                target="_blank"
                rel="noreferrer"
              >
                {tp('view-site')}
              </a>
            )}
          </span>
        </Fact>
        <Fact term={ts('products')}>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{count(category.counts.liveProducts)}</span>
            <a
              className="font-medium text-link underline"
              href={`/catalog/products?categoryId=${category.id}`}
            >
              {ts('view-products')}
            </a>
          </span>
        </Fact>
        <Fact term={ts('offers')}>{count(category.counts.offers)}</Fact>
        <Fact term={ts('attribute-set')}>
          {category.featureSetCode === null ? (
            <span className="text-fg-muted">{ts('no-attribute-set')}</span>
          ) : fromName === null ? (
            category.featureSetCode
          ) : (
            ts('attribute-set-from', { code: category.featureSetCode, name: fromName })
          )}
        </Fact>
        <Fact term={ts('languages')}>
          {named.length === 0 ? (
            <span className="text-fg-muted">{ts('no-languages')}</span>
          ) : (
            listText(named, pageLocale)
          )}
        </Fact>
      </dl>

      {finish.length > 0 ? (
        <section
          aria-label={ts('finish')}
          className="flex flex-col gap-2 rounded-md border border-line bg-subtle p-3"
        >
          <h3 className="m-0 text-sm font-semibold">{ts('finish')}</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {finish.map((item) => (
              <li key={item.key}>
                <a className="font-medium text-link underline" href={`${pagePath}?tab=${item.tab}`}>
                  {ts(`finish-${item.key}`, item.values ?? {})}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {open === 'add-child' ? (
        <CreateCategoryDialog
          reviewed={body.review?.reviewed === true}
          parent={category.id}
          parentName={title}
          treeVersion={body.treeVersion}
          supportedLocales={tree.supportedLocales}
          requiredLocales={body.requiredLocales}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onCreated={(newId) => {
            setOpen(null);
            onCreated(newId, category.id);
          }}
          onReload={() => done()}
        />
      ) : null}
      {open === 'hide' || open === 'discard' ? (
        <ConfirmCategoryDialog
          kind={open}
          body={body}
          name={title}
          descendants={descendants}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={() =>
            // A discarded category has no row left: focus goes to its parent's.
            done(
              t(`toolbar.note-${open}`),
              open === 'discard' ? (category.parentId ?? undefined) : undefined,
            )
          }
          onReload={() => done()}
        />
      ) : null}
      {open === 'slug' ? (
        <ChangeSlugDialog
          body={body}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onSaved={() => done(t('toolbar.note-slug'))}
          onReload={() => done()}
        />
      ) : null}
      {open === 'move-products' ? (
        <MoveProductsDialog
          reviewed={body.review?.reviewed === true}
          categoryId={category.id}
          name={title}
          rows={tree.categories}
          locale={pageLocale}
          csrfToken={csrfToken}
          onClose={(started) => (started ? done(t('toolbar.note-move-products')) : setOpen(null))}
          onReload={() => done()}
        />
      ) : null}
      {open === 'move' || open === 'merge' || open === 'archive' ? (
        <RestructureDialog
          kind={open}
          body={body}
          name={title}
          rows={tree.categories}
          locale={pageLocale}
          maxDepth={tree.maxDepth}
          canManageTax={canManageTax}
          csrfToken={csrfToken}
          onClose={() => setOpen(null)}
          onDone={(result) => done(t(`toolbar.note-${open}`), undefined, result ?? undefined)}
          onReload={() => done()}
        />
      ) : null}
    </div>
  );
}

function Fact({ term, children }: { readonly term: string; readonly children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-line py-2">
      <dt className="text-sm text-fg-muted">{term}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </div>
  );
}
