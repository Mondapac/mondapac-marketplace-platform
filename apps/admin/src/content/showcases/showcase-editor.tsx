'use client';

import {
  BackLink,
  Banner,
  Button,
  IconChoiceGrid,
  Menu,
  PageHeader,
  Select,
  SwitchRow,
  TextField,
  toast,
  type MenuItem,
} from '@mondapac/ui';
import { ShowcaseGlyph } from '@mondapac/ui/showcase-icons';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi } from '../../api/client.ts';
import { useCategoryChoices } from '../../catalog/product-form/category-choices.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../../shared/format.ts';
import { listText } from '../../shared/intl.ts';
import { pagePath } from '../pages/page-types.ts';
import {
  CampaignDatesNote,
  HiddenByCampaignBadge,
  useCampaignsOf,
  useContentCampaigns,
} from '../campaign-dates/campaign-notes.tsx';
import { ShowcaseAddToPageDialog } from './showcase-add-to-page.tsx';
import { ShowcaseConfirmDialog, ShowcasePublishDialog } from './showcase-dialogs.tsx';
import {
  FORM_FALLBACK_SOURCES,
  fallbackAfterSourceChange,
  relatedFallbacksOf,
  formOf,
  hasErrors,
  hasRows,
  mapProblems,
  personalSetAside,
  requestOf,
  sameForm,
  sourceNeeds,
  validate,
  type FieldCode,
  type FieldErrors,
  type FormField,
  type ShowcaseForm,
} from './showcase-form.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import { ShowcaseCategoryField } from './showcase-category-field.tsx';
import { ShowcaseBrandField } from './showcase-brand-field.tsx';
import { ShowcaseStatusBadge } from './showcase-labels.tsx';
import { ShowcaseTranslationsLine } from './showcase-translations.tsx';
import { ShowcasePerformance } from './showcase-performance.tsx';
import { ShowcasePreview } from './showcase-preview.tsx';
import { ShowcaseWindowDialog } from './showcase-window-dialog.tsx';
import { RecurrenceFields } from './showcase-recurrence-fields.tsx';
import { RecurrenceSummary } from './showcase-recurrence-summary.tsx';
import {
  CARD_DETAILS,
  CARD_SIZES,
  COLOUR_PRESETS,
  CATEGORY_LIMITS,
  FORM_BRAND_SOURCES,
  FORM_CATEGORY_SOURCES,
  FORM_PRODUCT_SOURCES,
  FORM_RELATED_SOURCES,
  isRelatedSource,
  MAX_EXCLUDED,
  MAX_PINNED,
  PRODUCT_LIMITS,
  RANK_WINDOWS,
  SHOWCASES_PATH,
  SHOWCASE_DEVICES,
  SHOWCASE_ICONS,
  SHOWCASE_ORDERS,
  SUBTITLE_MAX,
  TITLE_MAX,
  detailPath,
  showcasePath,
  PERSONAL_LAYOUTS,
  isPersonalSource,
  type ShowcaseDetail,
  type ShowcaseGates,
} from './showcase-types.ts';

const LAYOUTS: Readonly<Record<string, readonly string[]>> = {
  product: ['carousel', 'grid', 'ranked-list', 'deal-band'],
  brand: ['tile-row'],
  category: ['tile-row', 'grid'],
};

type Dialog = 'publish' | 'pause' | 'resume' | 'archive' | 'duplicate' | 'window' | 'page' | null;

function Section({
  id,
  title,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-5 rounded-lg border border-line bg-surface p-4 sm:p-6"
    >
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/**
 * One showcase's page: the status and its commands, and the form in five sections (content,
 * products, look, each card, where and when). Saving replaces the whole draft; buyers see a draft
 * only after Publish. Preview shows the unsaved form. Without the edit key (or on an archived
 * showcase) the form is read-only.
 */
export function ShowcaseEditor({
  showcase,
  gates,
  canAddToPage,
  canTranslate = false,
  canOpenCampaigns = false,
  csrfToken,
  zone,
}: {
  readonly showcase: ShowcaseDetail;
  readonly gates: ShowcaseGates;
  /** The signed-in admin holds the page edit key too. */
  readonly canAddToPage: boolean;
  /** The signed-in admin holds the translation key (the Translations window). */
  readonly canTranslate?: boolean;
  /** The signed-in admin may open the page of a marketing campaign. */
  readonly canOpenCampaigns?: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.showcases.editor');
  const tcheck = useTranslations('content.showcases.dialog.publish.check');
  const locale = useLocale();
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  const [detail, setDetail] = useState(showcase);
  // The layout before a personal source changed it, to bring back if another source is chosen.
  const [layoutBeforePersonal, setLayoutBeforePersonal] = useState<string | null>(null);
  const [baseline, setBaseline] = useState(() => formOf(showcase, zone));
  const [form, setForm] = useState<ShowcaseForm>(baseline);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  /** Someone else saved the draft since this form was read: Reload shows theirs. */
  const [stale, setStale] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [previewing, setPreviewing] = useState(false);
  const { choices, load: loadChoices } = useCategoryChoices();

  const campaigns = useCampaignsOf(useContentCampaigns('SHOWCASE'), detail.id);

  const archived = detail.status === 'archived';
  const editable = gates.edit && !archived;
  const content = detail.content;
  const product = content === 'product';
  const dirty = !sameForm(form, baseline);
  const leaveGuard = useEditorLeaveGuard(dirty && gates.edit, t('form'));
  const needs = sourceNeeds(form.sourceKind, content);
  useEffect(() => {
    if (needs.category || (needs.items && content === 'category')) loadChoices();
  }, [needs.category, needs.items, content, loadChoices]);
  useEffect(() => {
    if (focusRequest === 0) return;
    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [focusRequest]);

  function change(patch: Partial<ShowcaseForm>, ...fields: FormField[]) {
    setForm((previous) => ({ ...previous, ...patch }));
    if (fields.length > 0) {
      setErrors((previous) => {
        const next = { ...previous };
        for (const field of fields) delete next[field];
        return next;
      });
    }
  }

  const messageFor = (field: FormField, code: FieldCode): string => {
    const max =
      field === 'title'
        ? TITLE_MAX
        : field === 'subtitle'
          ? SUBTITLE_MAX
          : field === 'pinned'
            ? MAX_PINNED
            : MAX_EXCLUDED;
    return t(`error.${field}.${code}`, { max, min: PRODUCT_LIMITS.min, limit: PRODUCT_LIMITS.max });
  };
  const errorOf = (field: FormField): string | undefined => {
    const code = errors[field];
    if (code === undefined) return undefined;
    return t.has(`error.${field}.${code}`) ? messageFor(field, code) : t(`error.generic-field`);
  };

  const repeatProblem = errors.repeat ?? null;

  function failWith(found: FieldErrors) {
    setErrors(found);
    setProblem(t('error.summary'));
    setFocusRequest((n) => n + 1);
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (!editable || inFlight.current) return;
    setProblem(null);
    const checked = validate(form, zone, content);
    if (hasErrors(checked)) {
      failWith(checked);
      return;
    }
    setErrors({});
    const body = requestOf(form, detail, zone);
    if (body === null) {
      setProblem(t('error.generic'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    try {
      const result = await callApi<ShowcaseDetail>('PUT', detailPath(detail.id), body, csrfToken);
      if (result.ok) {
        const next = formOf(result.body, zone);
        setDetail(result.body);
        setBaseline(next);
        setForm(next);
        toast.success(t('saved', { version: result.body.draft?.versionNo ?? 0 }));
        return;
      }
      const failure = result.failure;
      if (failure.status === 401) {
        router.replace('/session-ended');
        return;
      }
      if (failure.code === 'validation.failed') {
        const mapped = mapProblems(failure.details?.fields ?? []);
        if (Object.keys(mapped.fields).length > 0) failWith(mapped.fields);
        else setProblem(t('error.generic'));
        return;
      }
      if (failure.code === 'storefront.showcase-draft-changed') {
        setProblem(t('error.draft-changed'));
        setStale(true);
        return;
      }
      setProblem(
        failure.code === 'network'
          ? t('error.network')
          : failure.code === 'storefront.showcase-archived'
            ? t('error.archived')
            : failure.code === 'storefront.showcase-version-limit'
              ? t('error.version-limit')
              : failure.code === 'storefront.showcase-not-found'
                ? t('error.not-found')
                : failure.status === 403
                  ? t('error.denied')
                  : t('error.generic'),
      );
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  function discard() {
    setForm(baseline);
    setErrors({});
    setProblem(null);
  }

  // After a command the page is read again; the editor keeps its form when it has changes.
  const refreshed = () => {
    setDialog(null);
    router.refresh();
  };
  const done = (kind: 'publish' | 'pause' | 'resume' | 'archive') => () => {
    toast.success(t(`done.${kind}`, { name: detail.internalName }));
    refreshed();
  };

  const served = detail.status === 'live' || detail.status === 'scheduled';
  const menu: MenuItem[] = [];
  if (gates.pause && served) {
    menu.push({ id: 'pause', label: t('pause'), onSelect: () => setDialog('pause') });
  }
  if (gates.pause && detail.status === 'paused') {
    menu.push({ id: 'resume', label: t('resume'), onSelect: () => setDialog('resume') });
  }
  if (gates.edit) {
    menu.push({ id: 'duplicate', label: t('duplicate'), onSelect: () => setDialog('duplicate') });
  }
  if (gates.edit && !archived) {
    menu.push({
      id: 'archive',
      label: t('archive'),
      tone: 'critical',
      onSelect: () => setDialog('archive'),
    });
  }
  const canPublish = gates.publish && !archived && detail.draft !== null;
  const previewBody = (() => {
    if (!hasErrors(validate(form, zone, content))) {
      const body = requestOf(form, detail, zone);
      if (body === null) return null;
      return {
        content,
        config: body.config,
        chosen: body.chosen,
        pinned: body.pinned,
        excluded: body.excluded,
      };
    }
    return null;
  })();

  const sources = [
    ...(product
      ? [...FORM_PRODUCT_SOURCES, ...FORM_RELATED_SOURCES]
      : content === 'brand'
        ? FORM_BRAND_SOURCES
        : FORM_CATEGORY_SOURCES),
    ...(detail.draft?.config?.source.kind === 'seller' ||
    detail.draft?.config?.source.kind === 'page-context'
      ? [detail.draft.config.source.kind]
      : []),
  ];
  const personal = product && isPersonalSource(form.sourceKind);
  const setAside = personal
    ? personalSetAside(form, (detail.draft ?? detail.live)?.config ?? null)
    : [];
  const layoutOptions = (LAYOUTS[content] ?? []).map((value) => ({
    value,
    label: t(`layout.${value}`),
    disabled:
      (value === 'ranked-list' && form.sourceKind !== 'bestsellers') ||
      (personal && !PERSONAL_LAYOUTS.includes(value)),
  }));
  const orderOptions = SHOWCASE_ORDERS.map((value) => ({
    value,
    label: t(`order.${value}`),
    disabled:
      (value === 'ending-soonest' && form.sourceKind !== 'specials') ||
      (value !== 'source' && (!product || form.layout === 'ranked-list')),
  }));
  const windowOpen = detail.live === null;
  const range = content === 'category' ? CATEGORY_LIMITS.max : PRODUCT_LIMITS.max;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <BackLink href={SHOWCASES_PATH} label={t('back')} />
          <PageHeader title={detail.internalName} />
          <div
            className="flex flex-wrap items-center gap-2"
            role="group"
            aria-label={t('versions')}
          >
            <ShowcaseStatusBadge status={detail.status} />
            {detail.status === 'live' ? <HiddenByCampaignBadge value={campaigns} /> : null}
            <span className="text-sm text-fg-muted">
              {detail.live === null
                ? t('not-live')
                : t('live-version', { version: detail.live.versionNo })}
              {detail.draft === null
                ? ''
                : ` · ${t('draft-version', { version: detail.draft.versionNo })}`}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {gates.edit ? (
            <Button variant="secondary" onClick={() => setPreviewing(true)}>
              {t('preview')}
            </Button>
          ) : null}
          {canAddToPage && !archived ? (
            <Button variant="secondary" onClick={() => setDialog('page')}>
              {t('add-to-page')}
            </Button>
          ) : null}
          {canPublish ? (
            <Button
              disabled={dirty}
              title={dirty ? t('publish-unsaved') : undefined}
              onClick={() => setDialog('publish')}
            >
              {t('publish')}
            </Button>
          ) : null}
          {menu.length === 0 ? null : <Menu label={t('more')} items={menu} />}
        </div>
      </div>
      {detail.checks.filter((check) => check.severity === 'block').length > 0 ? (
        <Banner tone="critical" title={t('blocking')}>
          <ul className="m-0 list-disc ps-5">
            {detail.checks
              .filter((check) => check.severity === 'block')
              .map((check) => (
                <li key={`${check.code}:${check.path}`}>
                  {tcheck.has(check.code) ? tcheck(check.code) : check.code}
                </li>
              ))}
          </ul>
        </Banner>
      ) : null}
      {archived ? null : (
        <CampaignDatesNote
          kind="SHOWCASE"
          value={campaigns}
          zone={zone}
          canOpen={canOpenCampaigns}
        />
      )}
      {detail.checks.filter((check) => check.severity === 'warn').length > 0 ? (
        <Banner tone="attention" title={t('warnings')}>
          <ul className="m-0 list-disc ps-5">
            {detail.checks
              .filter((check) => check.severity === 'warn')
              .map((check) => (
                <li key={`${check.code}:${check.path}`}>
                  {tcheck.has(check.code) ? tcheck(check.code) : check.code}
                </li>
              ))}
          </ul>
        </Banner>
      ) : null}
      {(detail.blockedFields ?? []).length > 0 ? (
        <Banner tone="attention">{t('blocked-words')}</Banner>
      ) : null}
      {!gates.edit ? <Banner tone="info">{t('read-only')}</Banner> : null}
      {gates.edit && archived ? <Banner tone="info">{t('archived')}</Banner> : null}
      {detail.live !== null && detail.draft !== null && gates.edit && !archived ? (
        <Banner tone="info">{t('draft-note')}</Banner>
      ) : null}
      <form
        ref={formRef}
        aria-label={t('form')}
        noValidate
        onSubmit={(event) => void save(event)}
        className="flex min-w-0 flex-col gap-4"
      >
        {problem === null ? null : (
          <Banner tone="critical">
            {problem}
            {stale ? (
              <>
                {' '}
                <Button type="button" variant="link" onClick={() => router.refresh()}>
                  {t('reload')}
                </Button>
              </>
            ) : null}
          </Banner>
        )}
        <fieldset disabled={!editable} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
          <Section id="showcase-content" title={t('section.content')}>
            <TextField
              label={t('name')}
              help={t('name-help')}
              value={form.internalName}
              autoComplete="off"
              error={errorOf('internalName')}
              onChange={(event) => change({ internalName: event.target.value }, 'internalName')}
            />
            <p className="m-0 text-sm text-fg">
              {t('content-fixed', { content: t(`content.${content}`) })}
            </p>
            <TextField
              label={t('title')}
              optionalLabel={t('automatic')}
              help={t('title-help', { max: TITLE_MAX })}
              value={form.title}
              autoComplete="off"
              error={errorOf('title')}
              onChange={(event) => change({ title: event.target.value }, 'title')}
            />
            <TextField
              label={t('subtitle')}
              optionalLabel={t('optional')}
              value={form.subtitle}
              autoComplete="off"
              error={errorOf('subtitle')}
              onChange={(event) => change({ subtitle: event.target.value }, 'subtitle')}
            />
            <ShowcaseTranslationsLine
              showcaseId={detail.id}
              canTranslate={canTranslate}
              hasOwnTexts={[form.title, form.subtitle, form.fallbackTitle].some(
                (text) => text.trim() !== '',
              )}
              published={detail.live !== null}
              unsavedTexts={
                form.title !== baseline.title ||
                form.subtitle !== baseline.subtitle ||
                form.fallbackTitle !== baseline.fallbackTitle
              }
              csrfToken={csrfToken}
            />
            <IconChoiceGrid
              legend={t('icon')}
              name="showcase-icon"
              value={form.icon}
              help={t('icon-help')}
              options={SHOWCASE_ICONS.map((value) => ({
                value,
                label: t(`icons.${value}`),
                ...(value === 'none' ? {} : { glyph: <ShowcaseGlyph name={value} /> }),
              }))}
              onChange={(value) => change({ icon: value })}
            />
            <Select
              label={t('show-all')}
              value={form.showAll}
              options={(['auto', 'off', 'path'] as const).map((value) => ({
                value,
                label: t(`show-all-options.${value}`),
              }))}
              onChange={(event) =>
                change({ showAll: event.target.value as ShowcaseForm['showAll'] }, 'showAllPath')
              }
            />
            {form.showAll === 'path' ? (
              <TextField
                label={t('show-all-path')}
                help={t('show-all-path-help')}
                value={form.showAllPath}
                autoComplete="off"
                error={errorOf('showAllPath')}
                onChange={(event) => change({ showAllPath: event.target.value }, 'showAllPath')}
              />
            ) : null}
          </Section>

          <Section
            id="showcase-products"
            title={product ? t('section.products') : t(`section.items-${content}`)}
          >
            <Select
              label={product ? t('source') : t(`source-for.${content}`)}
              value={form.sourceKind}
              options={sources.map((value) => ({
                value,
                label: product ? t(`sources.${value}`) : t(`source-labels.${content}.${value}`),
                disabled: value === 'seller' || value === 'page-context',
                ...(isRelatedSource(value) ? { group: t('source-group.related') } : {}),
              }))}
              error={errorOf('source')}
              onChange={(event) => {
                const kind = event.target.value;
                const related = {
                  fallbackKind: fallbackAfterSourceChange(form.fallbackKind, kind),
                  hideWhenSoldOut: kind === 'bought-together' || form.hideWhenSoldOut,
                };
                // A personal source shows in a carousel or a grid, with no order or fallback.
                // The other settings stay in the form (the note names what a save sets aside),
                // so choosing another source again brings them back. Only a layout a personal
                // source cannot take changes, and comes back the same way.
                if (isPersonalSource(kind) && !PERSONAL_LAYOUTS.includes(form.layout)) {
                  setLayoutBeforePersonal(form.layout);
                  change({ sourceKind: kind, layout: 'carousel', ...related }, 'source', 'order');
                } else if (
                  !isPersonalSource(kind) &&
                  layoutBeforePersonal !== null &&
                  form.layout === 'carousel'
                ) {
                  change({ sourceKind: kind, layout: layoutBeforePersonal, ...related }, 'source');
                  setLayoutBeforePersonal(null);
                } else {
                  change({ sourceKind: kind, ...related }, 'source', 'order');
                }
              }}
            />
            {personal ? (
              <Banner tone="info">
                <p className="m-0">{t('personal-note')}</p>
                {setAside.length > 0 ? (
                  <p className="m-0 mt-2">
                    {t('personal-set-aside', {
                      list: listText(
                        setAside.map((key) => t(`set-aside.${key}`)),
                        locale,
                      ),
                    })}
                  </p>
                ) : null}
                {layoutBeforePersonal !== null ? (
                  <p className="m-0 mt-2">
                    {t('personal-layout', {
                      from: t(`layout.${layoutBeforePersonal}`),
                      to: t(`layout.${form.layout}`),
                    })}
                  </p>
                ) : null}
              </Banner>
            ) : null}
            {product && isRelatedSource(form.sourceKind) ? (
              <>
                <Banner tone="info">{t('related-note')}</Banner>
                <SwitchRow
                  label={t('hide-when-sold-out')}
                  help={t(
                    form.sourceKind === 'bought-together'
                      ? 'hide-when-sold-out-always'
                      : 'hide-when-sold-out-help',
                  )}
                  checked={form.sourceKind === 'bought-together' || form.hideWhenSoldOut}
                  disabled={!editable || form.sourceKind === 'bought-together'}
                  changed={form.hideWhenSoldOut !== baseline.hideWhenSoldOut}
                  onCheckedChange={(checked) => change({ hideWhenSoldOut: checked })}
                />
              </>
            ) : null}
            {needs.window ? (
              <Select
                label={t('window')}
                value={form.rankWindow}
                options={RANK_WINDOWS.map((value) => ({ value, label: t(`windows.${value}`) }))}
                onChange={(event) => change({ rankWindow: event.target.value })}
              />
            ) : null}
            {needs.category ? (
              <>
                <ShowcaseCategoryField
                  label={t('category')}
                  error={errorOf('source')}
                  ids={form.categoryId === '' ? [] : [form.categoryId]}
                  max={1}
                  ordered={false}
                  disabled={!editable}
                  categories={choices}
                  onRetry={loadChoices}
                  onChange={([categoryId]) => change({ categoryId: categoryId ?? '' }, 'source')}
                />
                {product ? (
                  <SwitchRow
                    label={t('include-subcategories')}
                    checked={form.includeSubcategories}
                    changed={form.includeSubcategories !== baseline.includeSubcategories}
                    onCheckedChange={(checked) => change({ includeSubcategories: checked })}
                  />
                ) : null}
              </>
            ) : null}
            {needs.brand ? (
              <ShowcaseBrandField
                label={t('brand')}
                error={errorOf('source')}
                ids={form.brandId === '' ? [] : [form.brandId]}
                max={1}
                ordered={false}
                disabled={!editable}
                onChange={([brandId]) => change({ brandId: brandId ?? '' }, 'source')}
              />
            ) : null}
            {needs.items && content === 'brand' ? (
              <ShowcaseBrandField
                label={t('items.chosen-brands')}
                help={t('items.brands-help')}
                error={errorOf('chosen')}
                ids={form.chosen}
                max={PRODUCT_LIMITS.max}
                ordered
                disabled={!editable}
                shown={Number(form.limit) || undefined}
                onChange={(chosen) => change({ chosen }, 'chosen')}
              />
            ) : null}
            {needs.items && content === 'category' ? (
              <ShowcaseCategoryField
                label={t('items.chosen-categories')}
                help={t('items.categories-help')}
                error={errorOf('chosen')}
                ids={form.chosen}
                max={CATEGORY_LIMITS.max}
                ordered
                disabled={!editable}
                shown={Number(form.limit) || undefined}
                categories={choices}
                onRetry={loadChoices}
                onChange={(chosen) => change({ chosen }, 'chosen')}
              />
            ) : null}
            {needs.items && product ? (
              <ProductPickerField
                label={t('items.chosen')}
                help={t('items.chosen-help')}
                error={errorOf('chosen')}
                ids={form.chosen}
                max={PRODUCT_LIMITS.max}
                ordered
                disabled={!editable}
                shown={Number(form.limit) || undefined}
                onChange={(chosen) => change({ chosen }, 'chosen')}
              />
            ) : null}
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField
                label={t('limit')}
                help={t('limit-help', { min: PRODUCT_LIMITS.min, max: range })}
                inputMode="numeric"
                value={form.limit}
                error={errorOf('limit')}
                onChange={(event) => change({ limit: event.target.value }, 'limit', 'minimum')}
              />
              <TextField
                label={t('minimum')}
                help={t('minimum-help')}
                inputMode="numeric"
                value={form.minimum}
                error={errorOf('minimum')}
                onChange={(event) => change({ minimum: event.target.value }, 'minimum')}
              />
            </div>
            {product && !personal ? (
              <TextField
                label={t('per-seller')}
                optionalLabel={t('optional')}
                help={t('per-seller-help')}
                inputMode="numeric"
                value={form.perSellerLimit}
                error={errorOf('perSellerLimit')}
                onChange={(event) =>
                  change({ perSellerLimit: event.target.value }, 'perSellerLimit')
                }
              />
            ) : null}
            {product && !personal ? (
              <Select
                label={t('order-label')}
                value={form.order}
                options={orderOptions}
                error={errorOf('order')}
                onChange={(event) => change({ order: event.target.value }, 'order')}
              />
            ) : null}
            {product && !personal ? (
              <>
                <SwitchRow
                  label={t('specials-only')}
                  help={t('specials-only-help')}
                  checked={form.specialsOnly}
                  changed={form.specialsOnly !== baseline.specialsOnly}
                  onCheckedChange={(checked) => change({ specialsOnly: checked })}
                />
                <SwitchRow
                  label={t('in-stock-only')}
                  checked={form.inStockOnly}
                  changed={form.inStockOnly !== baseline.inStockOnly}
                  onCheckedChange={(checked) => change({ inStockOnly: checked })}
                />
                <Select
                  label={t('fallback')}
                  help={t('fallback-help')}
                  value={form.fallbackKind}
                  options={[
                    { value: '', label: t('fallback-none') },
                    ...FORM_FALLBACK_SOURCES.map((value) => ({
                      value,
                      label: t(`sources.${value}`),
                    })),
                    ...relatedFallbacksOf(form.sourceKind).map((value) => ({
                      value,
                      label: t(`sources.${value}`),
                      group: t('source-group.related'),
                    })),
                    ...(form.fallbackKind === 'kept'
                      ? [{ value: 'kept', label: t('fallback-kept') }]
                      : []),
                  ]}
                  onChange={(event) => change({ fallbackKind: event.target.value })}
                />
                {form.fallbackKind === 'bestsellers' ? (
                  <Select
                    label={t('window')}
                    value={form.fallbackWindow}
                    options={RANK_WINDOWS.map((value) => ({ value, label: t(`windows.${value}`) }))}
                    onChange={(event) => change({ fallbackWindow: event.target.value })}
                  />
                ) : null}
                {form.fallbackKind === '' ? null : (
                  <TextField
                    label={t('fallback-title')}
                    optionalLabel={t('automatic')}
                    value={form.fallbackTitle}
                    autoComplete="off"
                    error={errorOf('fallbackTitle')}
                    onChange={(event) =>
                      change({ fallbackTitle: event.target.value }, 'fallbackTitle')
                    }
                  />
                )}
                <ProductPickerField
                  label={t('items.pinned')}
                  help={t('items.pinned-help', { max: MAX_PINNED })}
                  error={errorOf('pinned')}
                  ids={form.pinned}
                  max={MAX_PINNED}
                  ordered
                  disabled={!editable}
                  onChange={(pinned) => change({ pinned }, 'pinned')}
                />
                <ProductPickerField
                  label={t('items.excluded')}
                  help={t('items.excluded-help')}
                  error={errorOf('excluded')}
                  ids={form.excluded}
                  max={MAX_EXCLUDED}
                  ordered={false}
                  disabled={!editable}
                  onChange={(excluded) => change({ excluded }, 'excluded')}
                />
              </>
            ) : null}
          </Section>

          <Section id="showcase-look" title={t('section.look')}>
            <Select
              label={t('layout-label')}
              value={form.layout}
              options={layoutOptions}
              onChange={(event) =>
                change(
                  {
                    layout: event.target.value,
                    order: event.target.value === 'ranked-list' ? 'source' : form.order,
                  },
                  'rows',
                  'order',
                )
              }
            />
            {hasRows(form.layout) ? (
              <TextField
                label={t('rows')}
                inputMode="numeric"
                value={form.rows}
                error={errorOf('rows')}
                onChange={(event) => change({ rows: event.target.value }, 'rows')}
              />
            ) : null}
            <Select
              label={t('colour')}
              value={form.colourPreset}
              options={[...COLOUR_PRESETS, 'custom'].map((value) => ({
                value,
                label: t(`colours.${value}`),
              }))}
              error={errorOf('colour')}
              onChange={(event) => change({ colourPreset: event.target.value }, 'colour')}
            />
            {form.colourPreset === 'custom' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField
                  label={t('colour-background')}
                  help={t('colour-help')}
                  value={form.colourBackground}
                  autoComplete="off"
                  error={errorOf('colour')}
                  onChange={(event) => change({ colourBackground: event.target.value }, 'colour')}
                />
                <TextField
                  label={t('colour-text')}
                  help={t('colour-text-help')}
                  value={form.colourText}
                  autoComplete="off"
                  onChange={(event) => change({ colourText: event.target.value }, 'colour')}
                />
              </div>
            ) : null}
            {product ? (
              <Select
                label={t('card-size')}
                value={form.cardSize}
                options={CARD_SIZES.map((value) => ({ value, label: t(`card-sizes.${value}`) }))}
                onChange={(event) => change({ cardSize: event.target.value })}
              />
            ) : null}
            <Select
              label={t('devices')}
              value={form.devices}
              options={SHOWCASE_DEVICES.map((value) => ({
                value,
                label: t(`device-options.${value}`),
              }))}
              onChange={(event) => change({ devices: event.target.value })}
            />
          </Section>

          {product ? (
            <Section id="showcase-card" title={t('section.card')}>
              <p className="m-0 text-sm text-fg-muted">{t('card-note')}</p>
              {CARD_DETAILS.map((key) => (
                <SwitchRow
                  key={key}
                  label={t(`card.${key}`)}
                  help={t(`card-help.${key}`)}
                  checked={form.card[key]}
                  changed={form.card[key] !== baseline.card[key]}
                  onCheckedChange={(checked) => change({ card: { ...form.card, [key]: checked } })}
                />
              ))}
            </Section>
          ) : null}

          <Section id="showcase-where" title={t('section.where')}>
            {windowOpen ? (
              <>
                <p className="m-0 text-sm text-fg-muted">{t('window-note', { zone })}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  <TextField
                    label={t('starts')}
                    type="datetime-local"
                    value={form.startsAt}
                    error={errorOf('window')}
                    onChange={(event) => change({ startsAt: event.target.value }, 'window')}
                  />
                  <TextField
                    label={t('ends')}
                    type="datetime-local"
                    value={form.endsAt}
                    onChange={(event) => change({ endsAt: event.target.value }, 'window', 'repeat')}
                  />
                </div>
                <RecurrenceFields
                  value={form.recurrence}
                  baseline={baseline.recurrence}
                  zone={zone}
                  problem={repeatProblem}
                  disabled={!editable}
                  onChange={(recurrence) => change({ recurrence }, 'repeat')}
                />
              </>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="m-0 text-sm text-fg">
                  {detail.startsAt == null && detail.endsAt == null
                    ? t('window-open')
                    : t('window-range', {
                        starts:
                          detail.startsAt == null
                            ? t('no-limit')
                            : shortInstantInZone(detail.startsAt, locale, zone),
                        ends:
                          detail.endsAt == null
                            ? t('no-limit')
                            : shortInstantInZone(detail.endsAt, locale, zone),
                      })}
                </p>
                <RecurrenceSummary
                  recurrence={detail.recurrence ?? null}
                  live={detail.status === 'live'}
                  zone={zone}
                />
                {gates.publish && !archived ? (
                  <Button type="button" variant="secondary" onClick={() => setDialog('window')}>
                    {t('change-window')}
                  </Button>
                ) : null}
              </div>
            )}
            <div className="flex flex-col gap-2">
              <h3 className="m-0 text-sm font-medium text-fg">{t('used-on')}</h3>
              {detail.usedOn.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('used-none')}</p>
              ) : (
                <ul className="m-0 flex list-none flex-col gap-1 p-0">
                  {detail.usedOn.map((use) => (
                    <li key={`${use.pageId}:${use.slot}:${use.state}`} className="text-sm">
                      <Link href={pagePath(use.pageId)} className="text-link underline">
                        <bdi>{use.title}</bdi>
                      </Link>{' '}
                      <span className="text-fg-muted">
                        {t('used-detail', {
                          slot: use.slot,
                          state: t(`used-state.${use.state}`),
                        })}
                        {use.enabled ? '' : ` · ${t('used-off')}`}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Section>
        </fieldset>
        {editable ? (
          <FormSaveBar
            dirty={dirty}
            saving={pending}
            saveLabel={t('save')}
            note={t('save-note')}
            onDiscard={discard}
          />
        ) : null}
        {leaveGuard}
      </form>
      <ShowcasePerformance
        showcaseId={detail.id}
        published={detail.live !== null || detail.status !== 'draft'}
      />
      <ShowcasePreview
        open={previewing}
        onClose={() => setPreviewing(false)}
        body={previewBody}
        csrfToken={csrfToken}
        unsaved={dirty}
        showcaseId={detail.id}
        canTranslate={canTranslate}
        related={
          product && (isRelatedSource(form.sourceKind) || isRelatedSource(form.fallbackKind))
        }
      />
      {dialog === 'publish' ? (
        <ShowcasePublishDialog
          showcase={{ id: detail.id, name: detail.internalName }}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => router.refresh()}
          onDone={done('publish')}
          canTranslate={canTranslate}
        />
      ) : null}
      {dialog === 'pause' || dialog === 'resume' || dialog === 'archive' ? (
        <ShowcaseConfirmDialog
          kind={dialog}
          showcase={{ id: detail.id, name: detail.internalName }}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => router.refresh()}
          onDone={done(dialog)}
        />
      ) : null}
      {dialog === 'duplicate' ? (
        <ShowcaseConfirmDialog
          kind="duplicate"
          showcase={{ id: detail.id, name: detail.internalName }}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onStale={() => router.refresh()}
          onDone={(copy) => {
            toast.success(t('done.duplicate', { name: detail.internalName }));
            router.push(showcasePath(copy.id));
          }}
        />
      ) : null}
      {dialog === 'window' ? (
        <ShowcaseWindowDialog
          showcase={detail}
          zone={zone}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onDone={(next) => {
            toast.success(t('done.window'));
            setDetail(next);
            refreshed();
          }}
        />
      ) : null}
      {dialog === 'page' ? (
        <ShowcaseAddToPageDialog
          showcase={{ id: detail.id, name: detail.internalName, content: detail.content }}
          csrfToken={csrfToken}
          onClose={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
