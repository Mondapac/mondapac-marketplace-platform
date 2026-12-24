'use client';

import { CheckboxRow, Select, SwitchRow } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import {
  LANDING_PAGES,
  PageRowsPickerField,
  isLandingPage,
} from '../../shared/picker/page-picker-field.tsx';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { useRowSource } from '../../shared/picker/picker-lookup.ts';
import { PRODUCTS, ProductRowsPickerField } from '../../shared/picker/product-picker-field.tsx';
import { ServiceAreaPickerField } from '../../shared/picker/service-area-picker-field.tsx';
import {
  SiteCategoryPickerField,
  type SiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { StoreRowsPickerField, storeReads } from '../../shared/picker/store-picker-field.tsx';
import { shortId } from '../../shared/short-id.ts';
import { EditorCard, RadioCards, type PopupSectionProps } from './popup-fields.tsx';
import { areaIds, newRow, type PageRow, type RowErrors } from './popup-form.ts';
import { pagesView, withPicks, withWhole, type PickedScope } from './popup-pages.ts';
import { AREAS_SERVED, DEVICES, MAX_AREAS, MAX_PAGES } from './popup-types.ts';
import { PopupWhereSummary } from './popup-where-summary.tsx';

/**
 * "Where and to whom": the pages of the buyer site, picked by name, the devices and the delivery
 * areas, with one sentence under them that says what buyers get (popup upgrade PR 3.2).
 */
export function PopupWhereSection({
  form,
  errorOf,
  change,
  rowErrors,
  disabled,
  categories,
  csrfToken,
  changePages,
}: PopupSectionProps & {
  readonly rowErrors: RowErrors;
  readonly disabled: boolean;
  /** The buyer site's tree, held by the editor. */
  readonly categories: SiteCategories;
  /** For the store picker: the Sellers list takes its search in a body. */
  readonly csrfToken: string;
  /** Changes the pages and clears the problems of the rows that changed. */
  readonly changePages: (pages: readonly PageRow[]) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const view = pagesView(form.pages);
  const idsOf = (rows: readonly PageRow[]) => rows.map((row) => row.scopeId);
  const products = useRowSource(idsOf(view.products), PRODUCTS);
  const stores = useRowSource(idsOf(view.sellers), storeReads(csrfToken));
  const landings = useRowSource(idsOf(view.landings), LANDING_PAGES);

  return (
    <EditorCard section="where" title={t('section.where')}>
      <PagesFields
        pages={form.pages}
        error={errorOf('pages')}
        rowErrors={rowErrors}
        disabled={disabled}
        categories={categories}
        products={products}
        stores={stores}
        landings={landings}
        onChange={changePages}
      />
      <Select
        label={t('devices')}
        value={form.devices}
        help={t('devices-help')}
        options={DEVICES.map((device) => ({ value: device, label: t(`device.${device}`) }))}
        onChange={(event) =>
          // The trigger is checked against the devices, so its problem may be gone too.
          change(
            { devices: DEVICES.find((each) => each === event.target.value) ?? 'all' },
            'trigger',
          )
        }
      />
      <AreasField
        areas={areaIds(form.areas)}
        error={errorOf('areas')}
        disabled={disabled}
        onChange={(areas) => change({ areas: areas.join('\n') }, 'areas')}
      />
      <p className="m-0 text-sm text-fg-muted">{t('audience-note')}</p>
      <PopupWhereSummary
        form={form}
        categories={categories}
        productNameOf={(id) => products.rowOf(id)?.name ?? null}
        storeNameOf={(id) => stores.rowOf(id)?.storeName ?? null}
        landingNameOf={(id) => landings.rowOf(id)?.title ?? null}
      />
    </EditorCard>
  );
}

function PagesFields({
  pages,
  error,
  rowErrors,
  disabled,
  categories,
  products,
  stores,
  landings,
  onChange,
}: {
  readonly pages: readonly PageRow[];
  readonly error: string | undefined;
  readonly rowErrors: RowErrors;
  readonly disabled: boolean;
  readonly categories: SiteCategories;
  readonly products: Parameters<typeof ProductRowsPickerField>[0]['rows'];
  readonly stores: Parameters<typeof StoreRowsPickerField>[0]['rows'];
  readonly landings: Parameters<typeof PageRowsPickerField>[0]['rows'];
  readonly onChange: (pages: readonly PageRow[]) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const view = pagesView(pages);
  // The rows a wider choice took out, given back when it is turned off again.
  const before = useRef<Partial<Record<'all' | PickedScope, readonly PageRow[]>>>({});

  const chooseEvery = (every: boolean) => {
    if (every === view.every) return;
    if (every) {
      before.current.all = pages;
      onChange([newRow('all')]);
      return;
    }
    const kept = pages.filter((row) => row.scope !== 'all');
    const back = before.current.all ?? [newRow('home')];
    onChange(kept.length > 0 ? kept : back);
  };
  const chooseWhole = (scope: 'home' | PickedScope, on: boolean) => {
    const next = withWhole(pages, scope, on);
    if (scope === 'home') {
      onChange(next);
      return;
    }
    const picks = scope === 'category' ? view.categories : view.products;
    if (on) before.current[scope] = picks;
    onChange(on || picks.length > 0 ? next : [...next, ...(before.current[scope] ?? [])]);
  };

  const problemOf = (rows: readonly (PageRow | undefined)[]) =>
    rows.map((row) => (row === undefined ? undefined : rowErrors[row.key])).find(Boolean);
  const categoryProblem = problemOf([view.waiting, ...view.categories]);
  const wholeProblem =
    error ??
    (problemOf(
      pages.filter(
        (row) =>
          ![
            view.waiting,
            ...view.categories,
            ...view.products,
            ...view.sellers,
            ...view.landings,
          ].includes(row),
      ),
    ) === undefined
      ? undefined
      : t('error.pages-row'));
  // At least two, so the field stays a list; the form itself refuses more pages than fit.
  const maxOf = (picked: number) => Math.max(2, MAX_PAGES - pages.length + picked);
  const covers = (scope: PickedScope) => view.whole.includes(scope);

  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      <legend className="sr-only">{t('pages')}</legend>
      <RadioCards
        legend={t('pages')}
        value={view.every ? 'every' : 'chosen'}
        options={(['every', 'chosen'] as const).map((value) => ({
          value,
          label: t(`pages-option.${value}`),
          help: t(`pages-option-help.${value}`),
        }))}
        onChange={(value) => chooseEvery(value === 'every')}
      />
      {wholeProblem === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {wholeProblem}
        </p>
      )}
      {view.every ? null : (
        <>
          <div className="flex min-w-0 flex-col gap-2">
            {(['home', 'category', 'product'] as const).map((scope) => (
              <CheckboxRow
                key={scope}
                touch
                label={t(`whole.${scope}`)}
                checked={view.whole.includes(scope)}
                disabled={disabled}
                // The first of them takes the focus after a refused save.
                aria-invalid={error !== undefined && scope === 'home' ? true : undefined}
                onChange={(event) => chooseWhole(scope, event.target.checked)}
              />
            ))}
          </div>
          {covers('category') && view.categories.length === 0 ? null : (
            <SiteCategoryPickerField
              label={t('categories')}
              help={t('categories-help')}
              error={
                categoryProblem === undefined
                  ? undefined
                  : t(
                      categoryProblem === 'required'
                        ? 'error.category-required'
                        : 'error.pages-row',
                    )
              }
              ids={view.categories.map((row) => row.scopeId)}
              max={maxOf(view.categories.length)}
              ordered={false}
              disabled={disabled}
              categories={categories}
              rowBody={(id) => {
                const row = view.categories.find((each) => each.scopeId === id);
                return row === undefined ? null : (
                  <div role="group" aria-label={categories.rowOf(id)?.name ?? shortId(id)}>
                    <SwitchRow
                      label={t('subcategories')}
                      checked={row.includeSubcategories}
                      disabled={disabled}
                      onCheckedChange={(includeSubcategories) =>
                        onChange(
                          pages.map((each) =>
                            each === row ? { ...row, includeSubcategories } : each,
                          ),
                        )
                      }
                    />
                  </div>
                );
              }}
              onChange={(ids) => onChange(withPicks(pages, 'category', ids))}
            />
          )}
          {covers('product') && view.products.length === 0 ? null : (
            <ProductRowsPickerField
              label={t('products')}
              error={problemOf(view.products) === undefined ? undefined : t('error.pages-row')}
              ids={view.products.map((row) => row.scopeId)}
              max={maxOf(view.products.length)}
              ordered={false}
              disabled={disabled}
              rows={products}
              onChange={(ids) => onChange(withPicks(pages, 'product', ids))}
            />
          )}
          <StoreRowsPickerField
            label={t('stores')}
            error={problemOf(view.sellers) === undefined ? undefined : t('error.pages-row')}
            ids={view.sellers.map((row) => row.scopeId)}
            max={maxOf(view.sellers.length)}
            ordered={false}
            disabled={disabled}
            rows={stores}
            onChange={(ids) => onChange(withPicks(pages, 'seller', ids))}
          />
          <PageRowsPickerField
            label={t('landing-pages')}
            error={problemOf(view.landings) === undefined ? undefined : t('error.pages-row')}
            ids={view.landings.map((row) => row.scopeId)}
            max={maxOf(view.landings.length)}
            ordered={false}
            disabled={disabled}
            reads={LANDING_PAGES}
            accepts={isLandingPage}
            rows={landings}
            onChange={(ids) => onChange(withPicks(pages, 'landing', ids))}
          />
        </>
      )}
      <p className="m-0 text-sm text-fg-muted">{t('pages-help')}</p>
    </fieldset>
  );
}

/**
 * The delivery areas. The buyer site does not use them yet (Y5): the field is off with the reason,
 * and areas an old draft holds can only be taken out. PR 4.2 turns the picker on.
 */
function AreasField({
  areas,
  error,
  disabled,
  onChange,
}: {
  readonly areas: readonly string[];
  readonly error: string | undefined;
  readonly disabled: boolean;
  readonly onChange: (areas: readonly string[]) => void;
}) {
  const t = useTranslations('content.popups.editor');
  const box = useRef<HTMLDivElement>(null);
  if (AREAS_SERVED) {
    return (
      <ServiceAreaPickerField
        label={t('areas')}
        help={t('areas-help')}
        error={error}
        ids={areas}
        max={MAX_AREAS}
        ordered={false}
        disabled={disabled}
        onChange={onChange}
      />
    );
  }
  return (
    <div ref={box} role="group" aria-label={t('areas')} className="flex min-w-0 flex-col gap-1.5">
      <span className="text-sm font-medium text-fg">{t('areas')}</span>
      <p
        data-empty-focus
        tabIndex={-1}
        className={`m-0 text-sm outline-none ${areas.length === 0 ? 'text-fg-muted' : 'text-attention-fg'}`}
      >
        {t(areas.length === 0 ? 'areas-not-served' : 'areas-not-served-clear')}
      </p>
      {error === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {error}
        </p>
      )}
      {areas.length === 0 ? null : (
        <PickedList
          rows={areas.map((id) => ({
            value: id,
            label: t('area-unnamed', { id: shortId(id) }),
            note: t('not-on-site'),
          }))}
          ordered={false}
          disabled={disabled}
          emptyFocus={box}
          onChange={onChange}
        />
      )}
    </div>
  );
}
