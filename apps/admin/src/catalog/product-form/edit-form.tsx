'use client';

import { useWriterCopy } from './form-copy.ts';
import {
  BackLink,
  Banner,
  Button,
  Card,
  DescriptionWriter,
  Dialog,
  FOOD_FACTS_COPY,
  FOOD_FIELDS,
  isFoodFactsField,
  LoadError,
  TaxCategoryField,
  TextAreaField,
  TextField,
  SaveBar,
  toast,
  useUnsavedChangesGuard,
  FormSkeleton,
  type SearchSelectLabels,
  PageHeader,
  useProductTax,
  withOriginalFoodNames,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { flushSync } from 'react-dom';
import { callApi } from '../../api/client.ts';
import { DescriptionOfferNote, withDescriptionOffer } from './description-offer.tsx';
import { AfterSaveCard, ImagesAfterSave } from './pre-creation.tsx';
import { AddSizesDialog } from './add-sizes-dialog.tsx';
import { canAddSizes, maxAxesOf, publishedAxesOf } from './add-sizes.ts';
import { AttributesSection } from './attributes-section.tsx';
import { FoodFactsCard } from './food-facts-card.tsx';
import { RelatedProductsCard } from './related-products-card.tsx';
import { CategoriesField } from './categories-field.tsx';
import { ShippingSafetySection } from './shipping-safety-section.tsx';
import { dangerousGoodsOf, storageTemperatureOf, withShippingSafety } from './shipping-safety.ts';
import { writerCategory, writerDetails } from './writer-inputs.ts';
import {
  attributeInputsOf,
  withListSuggestions,
  attributeValuesWith,
  categoryIdsOf,
  contentFrom,
  singleVariantWith,
  topicIdsOf,
  variantRowsOf,
  variantsWith,
  withMintedIds,
  type AttributeInput,
  type AttributeInputs,
  type VariantRow,
} from './draft-content.ts';
import { CertificationsSection } from './certifications-section.tsx';
import { problemOf, type FormProblem } from './errors.ts';
import type { StartProblem } from './start-problem.ts';
import { TagField, topicSentences, useKnownTags } from './tag-field.tsx';
import { ImagesSection } from './images-section.tsx';
import { blockersOf, listOf } from './publish-state.ts';
import {
  ActiveRow,
  OrganisationCard,
  SellersCard,
  StatusBadge,
  StatusCard,
} from './side-cards.tsx';
import {
  hasProblems,
  netQuantityProblem,
  netQuantityValue,
  problemsOfRows,
} from './variant-fields.ts';
import { NetQuantityField } from './net-quantity-field.tsx';
import { axesOf } from './variant-grid.ts';
import { useTaxCategoryOptions } from '../../shared/tax-category-options.ts';
import { useTaxFieldLabels } from './tax-field-labels.ts';
import { VariantsSection } from './variants-section.tsx';
import {
  BASE,
  BULK,
  MAX_TAGS,
  type BulkAnswer,
  type DraftSaved,
  type ProductCreated,
  type ProductImage,
  type ProductView,
  type Submitted,
  TOPIC_READ_PERMISSION,
} from './types.ts';
import { languageName } from '../../shared/intl.ts';

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The default-language title and description a saved draft holds. */
export function textsOf(
  content: Readonly<Record<string, unknown>> | undefined,
  locale: string,
): { name: string; description: string } {
  const texts = content?.['texts'];
  const entry = isObject(texts) ? texts[locale] : undefined;
  const read = (key: string) =>
    isObject(entry) && typeof entry[key] === 'string' ? entry[key] : '';
  return { name: read('name'), description: read('description') };
}

/**
 * The saved content with the default language's title and description replaced. Every other key of
 * the draft is sent back as it was, the other languages and the short description included.
 */
export function contentWithTexts(
  content: Readonly<Record<string, unknown>> | undefined,
  locale: string,
  next: { readonly name: string; readonly description: string },
): Record<string, unknown> {
  const stored = content?.['texts'];
  const texts: Record<string, unknown> = isObject(stored) ? { ...stored } : {};
  const saved = texts[locale];
  const entry: Record<string, unknown> = isObject(saved) ? { ...saved } : {};
  for (const [key, value] of Object.entries(next)) {
    const text = value.trim();
    if (text === '') delete entry[key];
    else entry[key] = text;
  }
  if (Object.keys(entry).length === 0) delete texts[locale];
  else texts[locale] = entry;
  return { ...(content ?? {}), texts };
}

/** The draft's ordered photo ids; the first is the main photo. */
export function imageIdsOf(content: Readonly<Record<string, unknown>> | undefined): string[] {
  const ids = content?.['imageIds'];
  return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : [];
}

/** The draft's photo ids that are still in the library; all of them when the library is unknown. */
export function knownImageIds(
  content: Readonly<Record<string, unknown>> | undefined,
  library: readonly ProductImage[] | null,
): string[] {
  const ids = imageIdsOf(content);
  if (library === null) return ids;
  const known = new Set(library.map((image) => image.imageId));
  return ids.filter((id) => known.has(id));
}

type Phase =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'not-found' }
  | {
      readonly kind: 'ready';
      readonly product: ProductView;
      /** `null` when the photo list could not be read; the rest of the form still works. */
      readonly images: readonly ProductImage[] | null;
    };

/** The admin's "Edit product" page: loads one platform product and shows its form. */
export function ProductEdit({
  productId,
  csrfToken,
  marketName,
  timeZone,
  canPause,
  permissionKeys = [],
  canReadTags = permissionKeys.includes(TOPIC_READ_PERMISSION),
  startProblem,
}: {
  readonly productId: string;
  readonly csrfToken: string;
  readonly marketName: string;
  /** The admin's own zone, for the date a product was paused. */
  readonly timeZone: string;
  /** The admin holds `catalog.product.pause`: the Active switch is shown. */
  readonly canPause: boolean;
  /**
   * The admin holds `catalog.topic.read`: the Tags field can search; otherwise it only lists.
   * Defaults to reading `permissionKeys`.
   */
  readonly canReadTags?: boolean;
  /** The admin's permission keys: the certificates card reads its own (view, edit). */
  readonly permissionKeys?: readonly string[];
  /** Why the page opens with an error: the first save of an Add page created the product only. */
  readonly startProblem?: StartProblem;
}) {
  const t = useTranslations('catalog.productForm');
  const tr = useTranslations('route');
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  // Bumped to remount the form on freshly read data.
  const [generation, setGeneration] = useState(0);
  // The error an Add save left in the URL: held here, apart from the remount counter (a dev
  // double effect or a re-read must not decide it), and cleared only by reading the product again.
  const [openingProblem, setOpeningProblem] = useState(startProblem);
  // The URL is clean once the page has taken the error: a refresh must not bring the old banner back (Next.js keeps its router in step with history.replaceState).
  useEffect(() => {
    if (startProblem !== undefined)
      window.history.replaceState(window.history.state, '', `/catalog/products/${productId}/edit`);
  }, [startProblem, productId]);

  const load = useCallback(async () => {
    setPhase({ kind: 'loading' });
    const [result, images] = await Promise.all([
      callApi<ProductView>('GET', `${BASE}/${productId}`),
      callApi<{ images: ProductImage[] }>('GET', `${BASE}/${productId}/images`),
    ]);
    if (result.ok) {
      setPhase({
        kind: 'ready',
        product: result.body,
        images: images.ok ? images.body.images : null,
      });
      setGeneration((value) => value + 1);
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (result.failure.status === 404) setPhase({ kind: 'not-found' });
    else setPhase({ kind: 'failed' });
  }, [productId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (phase.kind === 'loading') {
    return (
      <FormSkeleton
        label={t('loading')}
        slowLabel={tr('slow')}
        header
        sections={[{ fields: 4 }, { fields: 3 }, { fields: 3 }]}
      />
    );
  }
  if (phase.kind === 'failed') {
    return (
      <LoadError message={t('load-failed')} retryLabel={t('retry')} onRetry={() => void load()} />
    );
  }
  if (phase.kind === 'not-found') {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-fg-muted">{t('not-found')}</p>
        <BackLink href="/catalog/products" label={t('back')} />
      </div>
    );
  }
  return (
    <EditForm
      key={generation}
      product={phase.product}
      images={phase.images}
      csrfToken={csrfToken}
      marketName={marketName}
      timeZone={timeZone}
      canPause={canPause}
      canReadTags={canReadTags}
      permissionKeys={permissionKeys}
      startProblem={openingProblem}
      onReload={() => {
        setOpeningProblem(undefined);
        void load();
      }}
    />
  );
}

/** The language of a locale code in English ("en" is "English"); the code itself if unknown. */

/** True when the draft was saved after the published revision: the revision badge shows. */
function hasSavedRevision(product: ProductView): boolean {
  const { published, workingCopy } = product;
  if (published === null || workingCopy === null) return false;
  return Date.parse(workingCopy.lastSavedAt) > Date.parse(published.submittedAt);
}

export type { StartProblem };

/** What an Add page is, before anything exists: the types to choose from. */
export interface Creating {
  readonly productTypes: readonly string[];
}

export function EditForm({
  creating = null,
  onCreated = () => undefined,
  startProblem,
  product,
  images,
  csrfToken,
  marketName,
  timeZone,
  canPause,
  canReadTags,
  permissionKeys,
  onReload,
}: {
  readonly product: ProductView;
  readonly images: readonly ProductImage[] | null;
  readonly csrfToken: string;
  readonly marketName: string;
  readonly timeZone: string;
  readonly canPause: boolean;
  readonly canReadTags: boolean;
  readonly permissionKeys: readonly string[];
  readonly onReload: () => void;
  /** Set on the Add page: nothing is created until the first Save draft. */
  readonly creating?: Creating | null;
  /** The Add page moves here (the edit URL) once the product exists. */
  readonly onCreated?: (url: string) => void;
  readonly startProblem?: StartProblem | undefined;
}) {
  const t = useTranslations('catalog.productForm');
  const root = useTranslations();
  const locale = useLocale();
  const [typeCode, setTypeCode] = useState('');
  const [typeMissing, setTypeMissing] = useState(false);
  const typeRef = useRef<HTMLSelectElement>(null);
  const defaultLocale = product.locales.default;
  const { form } = product;
  const taxOptions = useTaxCategoryOptions(form.taxCategories);
  const taxLabels = useTaxFieldLabels();
  const configurable = product.variantModel === 'options';
  // Allergens and diets carry their default-locale name in every card and dialog below.
  const attributeFields = withOriginalFoodNames(
    form.fields.filter((field) => !field.isVariantOption),
    defaultLocale,
  );
  // The locked Food facts group has its own card (DA3); the rest stay in the details card. A set
  // without the allergen list is not a food set (the API reads it so too): no card then.
  const foodSet = attributeFields.some((field) => field.code === FOOD_FIELDS.contains);
  const foodFields = foodSet ? attributeFields.filter((field) => isFoodFactsField(field.code)) : [];
  const detailFields = foodSet
    ? attributeFields.filter((field) => !isFoodFactsField(field.code))
    : attributeFields;
  const [content, setContent] = useState(product.workingCopy?.content);
  const [texts, setTexts] = useState(() => {
    const saved = textsOf(content, defaultLocale);
    // The retired Description detail's text fills an empty description (core group phase 3).
    return {
      ...saved,
      description: withDescriptionOffer(
        saved.description,
        product.descriptionOffers ?? [],
        defaultLocale,
      ),
    };
  });
  const [categoryIds, setCategoryIds] = useState<string[]>(() => categoryIdsOf(content));
  const tax = useProductTax({
    categories: form.categories,
    categoryIds,
    draft: content,
    published: product.published?.content,
    everPublished: product.published !== null,
  });
  const [storageTemperature, setStorageTemperature] = useState(() => storageTemperatureOf(content));
  const [dangerousGoods, setDangerousGoods] = useState(() => dangerousGoodsOf(content));
  const [topicIds, setTopicIds] = useState<string[]>(() => topicIdsOf(content));
  const writerCopy = useWriterCopy();
  const knownTags = useKnownTags(product.topicRefs ?? [], locale);
  const [inputs, setInputs] = useState<AttributeInputs>(() =>
    withListSuggestions(
      attributeInputsOf(content, attributeFields),
      product.valueSuggestions ?? [],
    ),
  );
  const [rows, setRows] = useState<VariantRow[]>(() => variantRowsOf(content, product.variants));
  const [axes, setAxes] = useState<string[]>(() => axesOf(content, rows, form.fields));
  // A photo deleted while the draft still named it (the draft was not saved after) is dropped
  // here, and the form starts unsaved so the next save or publish writes the shorter list.
  const [imageIds, setImageIds] = useState<string[]>(() => knownImageIds(content, images));
  // A value the form put in for the admin (a matched country, the retired Description detail's
  // text; core group phase 3) also starts the form unsaved, so a publish saves it first.
  const [dirty, setDirty] = useState(
    () =>
      tax.prefilled ||
      knownImageIds(content, images).length !== imageIdsOf(content).length ||
      (product.valueSuggestions ?? []).length > 0 ||
      (product.descriptionOffers ?? []).some(
        (offer) => offer.kind === 'fill' && offer.locale === defaultLocale,
      ),
  );
  const [sizesOpen, setSizesOpen] = useState(false);
  // A new run of the dialog per opening: nothing of an earlier one (an error, a tick) survives.
  const [sizesRun, setSizesRun] = useState(0);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<FormProblem | null>(() =>
    startProblem === undefined ? null : { key: startProblem, details: [], reload: false },
  );
  const [refused, setRefused] = useState<DraftSaved['refusedFields']>([]);
  const [notices, setNotices] = useState<NonNullable<DraftSaved['variantNotices']>>([]);
  const [status, setStatus] = useState(product.status);
  const [publishedNo, setPublishedNo] = useState(product.published?.revisionNo ?? null);
  const [hasRevision, setHasRevision] = useState(() => hasSavedRevision(product));
  const [pausedAt, setPausedAt] = useState(product.pausedAt);
  const [justPublished, setJustPublished] = useState(false);
  const busy = useRef(false);
  const [confirm, setConfirm] = useState<'discard' | 'publish' | 'off' | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const savedName = textsOf(content, defaultLocale).name;
  const shownTitle = savedName === '' ? t('page.untitled') : savedName;
  // The dialog names what is about to go out: the title as it stands in the field.
  const typedTitle = texts.name.trim() === '' ? t('page.untitled') : texts.name.trim();
  // Leaving with edits that are not saved asks first (the same dialog the settings pages use).
  const guard = useUnsavedChangesGuard(dirty, {
    title: t('leave.title'),
    message:
      savedName === '' ? t('leave.message-untitled') : t('leave.message', { title: savedName }),
    stay: t('leave.stay'),
    leave: t('leave.leave'),
    destructive: true,
  });

  const fixedVariantIds = product.variants
    .filter((variant) => variant.state !== 'retired')
    .map((variant) => variant.variantId);
  const base = `${BASE}/${product.productId}`;
  const published = publishedNo !== null || status === 'published';
  // A product that was never published and has no title yet is still being added.
  const adding = creating !== null || (!published && savedName === '');
  const nextNo = (publishedNo ?? 0) + 1;
  const inactive = status === 'published' && pausedAt !== null;
  const publishedAxes = publishedAxesOf(product.published?.content, form.fields);
  const maxAxes = maxAxesOf(product.maxAxes);
  // A second type being added: every live variant must hold a value for it before publishing.
  const secondCodes =
    configurable && publishedAxes?.length === 1
      ? axes.filter((axis) => !publishedAxes.includes(axis))
      : [];
  const secondMissing = rows.some((row) =>
    secondCodes.some((axis) => (row.options[axis] ?? '') === ''),
  );

  const labels: Partial<SearchSelectLabels> = {
    search: t('select.search'),
    noResults: t('select.no-results'),
    loading: t('select.loading'),
    retry: t('select.retry'),
    remove: (name) => t('select.remove', { name }),
    limitReached: (max) => t('select.limit', { max }),
  };

  // What the freeze refused about the tags, in words, until the admin changes the tags.
  const tagIssues = problem?.topicIssues ?? [];
  const tagSentences = topicSentences(t, tagIssues, topicIds, knownTags, MAX_TAGS);

  const missing = blockersOf({
    name: texts.name,
    categoryIds,
    taxCategoryCode: tax.value,
    taxReasonReady: tax.choice.reasonReady,
    storageTemperature,
    fields: attributeFields,
    inputs,
  });
  /** The last refused save or publish named this field (`storageTemperature: required`, …). */
  const issueAt = (path: string) =>
    (problem?.details ?? []).some((line) => line.startsWith(`${path}:`));
  /** The API asks why the tax differs, but the form still reads the category's old value. */
  const taxStale = issueAt('taxReason') && !tax.choice.differs;
  /** A new value answers the refusal that named this field: its line goes from the problem. */
  const clearIssue = (path: string) =>
    setProblem((current) =>
      current === null || !current.details.some((line) => line.startsWith(`${path}:`))
        ? current
        : { ...current, details: current.details.filter((line) => !line.startsWith(`${path}:`)) },
    );
  // An Add page has nothing to publish yet: saving the draft comes first.
  const blockerItems = [
    ...missing.map((item) => t(`blockers.${item}`)),
    ...(creating === null ? [] : [t('blockers.save')]),
  ];
  const blockers =
    blockerItems.length === 0 ? null : t('blockers.lead', { items: listOf(blockerItems, locale) });
  const canPublish =
    creating === null && missing.length === 0 && (!published || dirty || hasRevision);

  function fail(failure: Parameters<typeof problemOf>[0]) {
    if (failure.status === 401) window.location.assign('/session-ended');
    else setProblem(problemOf(failure));
  }

  // A product without variants has one fixed variant: its net quantity is edited on the page.
  const single = configurable || creating !== null ? undefined : rows[0];

  function contentOf(list: readonly VariantRow[]): Record<string, unknown> {
    const withTexts = contentWithTexts(content, defaultLocale, texts);
    const withSingle =
      single?.variantId == null
        ? withTexts
        : singleVariantWith(
            withTexts,
            single.variantId,
            netQuantityValue(single.netAmount, single.netUnit),
          );
    const classified = contentFrom(withSingle, {
      categoryIds,
      topicIds,
      taxCategoryCode: tax.value,
      taxReason: tax.draftReason,
      attributeValues: attributeValuesWith(content, attributeFields, inputs, defaultLocale),
      // A photo taken off the product no longer counts as a pick of any variant.
      variants: configurable
        ? variantsWith(
            list.map((row) => ({
              ...row,
              imageIds: row.imageIds.filter((id) => imageIds.includes(id)),
            })),
          )
        : null,
      variantAxes: configurable ? axes : null,
    });
    const next = withShippingSafety(classified, { storageTemperature, dangerousGoods });
    if (imageIds.length > 0) next['imageIds'] = [...imageIds];
    else delete next['imageIds'];
    return next;
  }

  /** Saves the draft; 'saved' when the API took it whole, 'refused' when it dropped some texts. */
  async function save(): Promise<'saved' | 'refused' | false> {
    // Barcode, shipping and photo picks that cannot be saved are fixed first, next to their fields.
    if (configurable && hasProblems(problemsOfRows(rows))) {
      setProblem({ key: 'variant-fields', details: [], reload: false });
      return false;
    }
    if (single !== undefined && netQuantityProblem(single.netAmount, single.netUnit) !== null) {
      setProblem({ key: 'net-quantity', details: [], reload: false });
      return false;
    }
    let list = rows;
    let idsMinted = false;
    let next = contentOf(list);
    const ids = (): (string | null)[] =>
      configurable ? list.map((row) => row.variantId) : fixedVariantIds;
    let result = await callApi<DraftSaved>(
      'PUT',
      `${base}/draft`,
      { content: next, variantIds: ids() },
      csrfToken,
    );
    // A variant added here has no id until the server mints one: write the draft again with it.
    if (result.ok && list.some((row) => row.variantId === null)) {
      list = withMintedIds(list, result.body.variantIds);
      idsMinted = true;
      setRows(list);
      next = contentOf(list);
      result = await callApi<DraftSaved>(
        'PUT',
        `${base}/draft`,
        { content: next, variantIds: ids() },
        csrfToken,
      );
    }
    if (!result.ok) {
      if (idsMinted && result.failure.status !== 401) {
        // The server holds the new variants but the draft still names them by their local keys.
        setProblem({ key: 'partial', details: [], reload: false });
      } else fail(result.failure);
      return false;
    }
    setContent(next);
    setRefused(result.body.refusedFields);
    setNotices(result.body.variantNotices ?? []);
    setDirty(result.body.refusedFields.length > 0);
    if (published) setHasRevision(true);
    return result.body.refusedFields.length === 0 ? 'saved' : 'refused';
  }

  /**
   * The first Save draft of the Add page: the product is created with its type, the page content
   * is saved with the draft route, and the page moves to the edit URL. A content save that fails
   * still moves there; the edit page opens with the error.
   */
  async function createAndSave() {
    if (typeCode === '') {
      // The type sits in a card that can be far from the Save button: say so at the top, then take
      // the admin to the field.
      flushSync(() => {
        setTypeMissing(true);
        setProblem({ key: 'type-missing', details: [], reload: false });
        setPending(false);
      });
      busy.current = false;
      typeRef.current?.focus();
      typeRef.current?.scrollIntoView?.({ block: 'center' });
      return;
    }
    const created = await callApi<ProductCreated>('POST', BASE, { typeCode }, csrfToken);
    if (!created.ok) {
      busy.current = false;
      setPending(false);
      fail(created.failure);
      return;
    }
    const saved = await callApi<DraftSaved>(
      'PUT',
      `${BASE}/${created.body.productId}/draft`,
      { content: contentOf([]), variantIds: [...created.body.variantIds] },
      csrfToken,
    );
    if (!saved.ok && saved.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const outcome: StartProblem | null = !saved.ok
      ? 'draft-not-saved'
      : saved.body.refusedFields.length > 0
        ? 'draft-refused'
        : null;
    if (outcome === null) toast.success(t('notice.saved'));
    // The browser is leaving this page: stay busy, and drop the leave prompt.
    flushSync(() => setDirty(false));
    onCreated(
      `/catalog/products/${created.body.productId}/edit${outcome === null ? '' : `?saved=${outcome === 'draft-refused' ? 'refused' : 'failed'}`}`,
    );
  }

  async function run(action: 'save' | 'publish') {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    setJustPublished(false);
    if (creating !== null) {
      await createAndSave();
      return;
    }
    if (action === 'publish' && secondMissing) {
      setProblem({ key: 'second-missing', details: [], reload: false });
      busy.current = false;
      setPending(false);
      return;
    }
    if (dirty || action === 'save' || content === undefined) {
      const saved = await save();
      if (saved !== 'saved' || action === 'save') {
        busy.current = false;
        setPending(false);
        if (saved === 'saved')
          toast.success(t(published ? 'notice.revision-saved' : 'notice.saved'));
        return;
      }
    }
    const result = await callApi<Submitted>(
      'POST',
      `${base}/submit`,
      { replacePending: false },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    if (!result.ok) {
      fail(result.failure);
      return;
    }
    if (result.body.published) {
      setStatus('published');
      setPublishedNo(result.body.revisionNo);
      setHasRevision(false);
      setJustPublished(true);
    } else setSubmitted(true);
    toast.success(t(result.body.published ? 'notice.published' : 'notice.submitted'));
  }

  /** Turns a published product off (pause) or on (resume) through the bulk route, one id. */
  async function setActive(on: boolean) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<BulkAnswer>(
      'POST',
      BULK,
      { action: on ? 'resume' : 'pause', productIds: [product.productId] },
      csrfToken,
    );
    busy.current = false;
    setPending(false);
    setConfirm(null);
    if (!result.ok) {
      fail(result.failure);
      return;
    }
    if (result.body.counts.done !== 1) {
      setProblem({ key: 'pause-failed', details: [], reload: true });
      return;
    }
    setPausedAt(on ? null : new Date().toISOString());
    toast.success(t(on ? 'notice.turned-on' : 'notice.turned-off'));
  }

  /** Drops a product that was never published; the form is left without the leave prompt. */
  async function discard() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<{ productId: string }>('POST', `${base}/discard`, {}, csrfToken);
    busy.current = false;
    setPending(false);
    setConfirm(null);
    if (!result.ok) {
      fail(result.failure);
      return;
    }
    flushSync(() => setDirty(false));
    window.location.assign('/catalog/products');
  }

  /** Throws the edits away: the product is read again and the form starts over. */
  function discardChanges() {
    flushSync(() => setDirty(false));
    onReload();
  }

  const edited = () => {
    setDirty(true);
    setJustPublished(false);
  };
  const clearRefused = (match: (item: DraftSaved['refusedFields'][number]) => boolean) =>
    setRefused((list) => list.filter((item) => !match(item)));
  const refusedAt = (key: 'name' | 'description') =>
    refused.find(
      (item) => item.locale === defaultLocale && item.ref === null && item.field.endsWith(key),
    );
  const refusedMessage = (item: DraftSaved['refusedFields'][number] | undefined) =>
    item === undefined
      ? undefined
      : item.code.startsWith('claim-text')
        ? t('field.name-claim')
        : item.code === 'text.blocked-term'
          ? t('field.blocked-term')
          : t('refused-field');

  function submit(event: FormEvent) {
    event.preventDefault();
    void run('save');
  }

  const stale = problem?.key === 'stale';
  const publishing = confirm === 'publish';
  const variantCount = configurable ? rows.length : fixedVariantIds.length;

  return (
    <form
      // A focused field must not hide under the sticky save bar at the bottom (WCAG 2.4.11).
      className="flex flex-col gap-4 [&_:is(input,select,textarea,button,a)]:scroll-mb-32"
      onSubmit={submit}
      noValidate
    >
      {guard.dialog}
      {creating !== null ? null : (
        <AddSizesDialog
          key={sizesRun}
          open={sizesOpen}
          productId={product.productId}
          fields={form.fields}
          maxAxes={maxAxes}
          waiting={(product.pendingSubmittedAt ?? null) !== null}
          csrfToken={csrfToken}
          onClose={() => setSizesOpen(false)}
          onDone={() => {
            setSizesOpen(false);
            onReload();
          }}
          onStale={() => {
            setSizesOpen(false);
            onReload();
          }}
        />
      )}
      <Dialog
        open={confirm === 'discard'}
        title={t('discard.title')}
        onClose={() => setConfirm(null)}
        initialFocus={keepRef}
        actions={
          <>
            <Button ref={keepRef} variant="secondary" onClick={() => setConfirm(null)}>
              {t('discard.keep')}
            </Button>
            <Button variant="destructive-solid" loading={pending} onClick={() => void discard()}>
              {t('discard.confirm')}
            </Button>
          </>
        }
      >
        {t('discard.message')}
      </Dialog>
      <Dialog
        open={publishing}
        title={
          published
            ? t('publish-dialog.revision-title', { n: nextNo, title: typedTitle })
            : t('publish-dialog.title', { title: typedTitle })
        }
        onClose={() => setConfirm(null)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(null)}>
              {t('publish-dialog.cancel')}
            </Button>
            <Button
              loading={pending}
              onClick={() => {
                setConfirm(null);
                void run('publish');
              }}
            >
              {t('publish-dialog.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('publish-dialog.body', { market: marketName })}</p>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-fg-muted">{t('publish-dialog.variants')}</dt>
          <dd>{variantCount}</dd>
          <dt className="text-fg-muted">{t('publish-dialog.texts')}</dt>
          <dd>
            {t('publish-dialog.texts-value', { language: languageName(defaultLocale, locale) })}
          </dd>
        </dl>
      </Dialog>
      <Dialog
        open={confirm === 'off'}
        title={t('active.off.title', { title: shownTitle })}
        onClose={() => setConfirm(null)}
        initialFocus={keepRef}
        actions={
          <>
            <Button ref={keepRef} variant="secondary" onClick={() => setConfirm(null)}>
              {t('active.off.cancel')}
            </Button>
            <Button
              variant="destructive-solid"
              loading={pending}
              onClick={() => void setActive(false)}
            >
              {t('active.off.confirm')}
            </Button>
          </>
        }
      >
        <p>{t('active.off.body')}</p>
        <dl className="mt-3 flex items-center justify-between gap-4 rounded-md bg-subtle p-3 text-sm">
          <dt>{t('active.off.impact')}</dt>
          <dd className="font-semibold">{product.offers.offerCount}</dd>
        </dl>
      </Dialog>
      <BackLink href="/catalog/products" label={t('back')} />
      <div className="flex flex-col gap-1">
        <PageHeader
          title={adding ? t('create.title') : <bdi>{shownTitle}</bdi>}
          {...(adding ? {} : { badges: <StatusBadge status={status} /> })}
        />
      </div>
      {justPublished ? (
        <Banner tone="success" title={t('banner.published-title', { title: shownTitle })}>
          {t('banner.published-body')}
        </Banner>
      ) : null}
      {notices.length > 0 ? (
        <Banner tone="info">
          <p>{t('grid.notice.duplicate', { count: notices.length })}</p>
          {[
            ...new Set(
              notices.flatMap((n) => (n.sellOnProductCode === null ? [] : [n.sellOnProductCode])),
            ),
          ].map((code) => (
            <p key={code}>{t('grid.notice.sell-on', { code })}</p>
          ))}
        </Banner>
      ) : null}
      {problem === null ? null : (
        <Banner
          tone={stale ? 'attention' : 'critical'}
          {...(stale ? { title: t('banner.stale-title') } : {})}
        >
          <p>{stale ? t('banner.stale-body') : t(`error.${problem.key}`, problem.values)}</p>
          {problem.details.length + tagSentences.length + (problem.foodIssues?.length ?? 0) > 0 ? (
            <ul className="mt-1 list-disc ps-5 text-sm">
              {tagSentences.map((line) => (
                <li key={line}>{line}</li>
              ))}
              {problem.details.map((line) => (
                <li key={line}>
                  {line.startsWith('taxReason:')
                    ? t(taxStale ? 'tax-field.changed' : 'tax-field.reason-short')
                    : line}
                </li>
              ))}
              {[...new Set((problem.foodIssues ?? []).map((item) => item.code))].map((code) => (
                <li key={code}>{FOOD_FACTS_COPY.issues[code] ?? code}</li>
              ))}
            </ul>
          ) : null}
          {problem.reload || taxStale ? (
            <Button variant="link" onClick={onReload}>
              {stale ? t('banner.reload') : t('reload')}
            </Button>
          ) : null}
        </Banner>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:grid-rows-[auto_1fr] lg:items-start">
        <div className="lg:col-start-2 lg:row-start-1">
          <StatusCard
            status={status}
            publishedNo={publishedNo}
            nextNo={nextNo}
            hasRevision={hasRevision}
            blockers={blockers}
            canPublish={canPublish}
            pending={pending}
            onPublish={() => setConfirm('publish')}
            onDiscard={
              creating !== null || published || submitted || status !== 'draft'
                ? null
                : () => setConfirm('discard')
            }
            active={
              canPause && status === 'published' ? (
                <ActiveRow
                  inactive={inactive}
                  pausedAt={pausedAt}
                  offerCount={product.offers.offerCount}
                  timeZone={timeZone}
                  pending={pending}
                  onChange={(on) => (on ? void setActive(true) : setConfirm('off'))}
                />
              ) : null
            }
          />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {inactive ? (
            <Banner tone="attention" title={t('active.banner-title')}>
              <p>{t('active.banner-body', { count: product.offers.offerCount })}</p>
              {canPause ? (
                <Button variant="link" disabled={pending} onClick={() => void setActive(true)}>
                  {t('active.turn-on')}
                </Button>
              ) : null}
            </Banner>
          ) : null}
          <Card title={t('title-card')}>
            <TextField
              name="name"
              label={t('field.name')}
              help={t('field.name-help')}
              value={texts.name}
              error={refusedMessage(refusedAt('name'))}
              onChange={(event) => {
                setTexts({ ...texts, name: event.target.value });
                clearRefused((item) => item.ref === null && item.field.endsWith('name'));
                edited();
              }}
            />
            <TextAreaField
              name="description"
              label={t('field.description')}
              optionalLabel={t('optional')}
              headAction={
                <DescriptionWriter
                  call={callApi}
                  base="catalog/admin/description-writer"
                  csrfToken={csrfToken}
                  productId={creating ? null : product.productId}
                  title={texts.name}
                  category={writerCategory(form.categories, categoryIds, defaultLocale)}
                  details={writerDetails(detailFields, inputs, defaultLocale)}
                  current={texts.description}
                  copy={writerCopy}
                  onText={(next) => {
                    setTexts({ ...texts, description: next });
                    clearRefused((item) => item.ref === null && item.field.endsWith('description'));
                    edited();
                  }}
                />
              }
              value={texts.description}
              error={refusedMessage(refusedAt('description'))}
              onChange={(event) => {
                setTexts({ ...texts, description: event.target.value });
                clearRefused((item) => item.ref === null && item.field.endsWith('description'));
                edited();
              }}
            />
            <DescriptionOfferNote
              offers={product.descriptionOffers ?? []}
              locale={defaultLocale}
              current={texts.description}
            />
            {creating !== null ? (
              <ImagesAfterSave />
            ) : (
              <ImagesSection
                productId={product.productId}
                csrfToken={csrfToken}
                library={images}
                imageIds={imageIds}
                onImageIds={(next) => {
                  setImageIds(next);
                  edited();
                }}
              />
            )}
          </Card>
          <Card title={t('category')}>
            <CategoriesField
              categories={form.categories}
              categoryIds={categoryIds}
              issues={problem?.categoryIssues}
              onChange={(ids) => {
                setCategoryIds(ids);
                tax.categoriesChanged(ids);
                // The refusals named the old list; they say nothing about this one.
                setProblem((current) =>
                  current?.categoryIssues === undefined
                    ? current
                    : { ...current, categoryIssues: { items: {} } },
                );
                edited();
              }}
            />
            <TaxCategoryField
              labels={taxLabels}
              options={taxOptions}
              value={tax.value}
              reason={tax.reason}
              categoryDefault={tax.categoryDefault}
              hasCategory={categoryIds.length > 0}
              reasonRequired={tax.choice.reasonRequired}
              reasonRefused={issueAt('taxReason')}
              onValue={(code) => {
                tax.setValue(code);
                edited();
              }}
              onReason={(reason) => {
                tax.setReason(reason);
                clearIssue('taxReason');
                edited();
              }}
            />
            <TagField
              ids={topicIds}
              known={knownTags}
              defaultLocale={defaultLocale}
              issues={tagIssues}
              max={MAX_TAGS}
              canRead={canReadTags}
              onChange={(ids) => {
                setTopicIds(ids);
                // The refusals named the old list; they say nothing about this one.
                setProblem((current) =>
                  current?.topicIssues === undefined ? current : { ...current, topicIssues: [] },
                );
                edited();
              }}
            />
          </Card>
          <ShippingSafetySection
            storageTemperature={storageTemperature}
            dangerousGoods={dangerousGoods}
            temperatureError={
              issueAt('storageTemperature') ? t('shipping-safety.temperature-error') : undefined
            }
            dangerousGoodsError={
              issueAt('dangerousGoods') ? t('shipping-safety.dangerous-goods-error') : undefined
            }
            onTemperature={(code) => {
              setStorageTemperature(code);
              clearIssue('storageTemperature');
              edited();
            }}
            onDangerousGoods={(code) => {
              setDangerousGoods(code);
              clearIssue('dangerousGoods');
              edited();
            }}
          />
          {single === undefined ? null : (
            <Card title={t('net-quantity.title')}>
              <NetQuantityField
                name="netQuantity"
                inCard
                amount={single.netAmount}
                unit={single.netUnit}
                onChange={(next) => {
                  setRows((current) =>
                    current.map((row) =>
                      row === single ? { ...row, netAmount: next.amount, netUnit: next.unit } : row,
                    ),
                  );
                  edited();
                }}
              />
            </Card>
          )}
          <AttributesSection
            fields={detailFields}
            inputs={inputs}
            defaultLocale={defaultLocale}
            refused={refused}
            labels={labels}
            categoryChosen={categoryIds.length > 0}
            matched={product.valueSuggestions ?? []}
            onChange={(code: string, value: AttributeInput | undefined) => {
              setInputs({ ...inputs, [code]: value });
              clearRefused((item) => item.ref === code);
              edited();
            }}
          />
          {foodFields.length === 0 ? null : (
            <FoodFactsCard
              fields={foodFields}
              inputs={inputs}
              refused={refused}
              issues={problem?.foodIssues ?? []}
              netQuantity={
                single === undefined ? null : { amount: single.netAmount, unit: single.netUnit }
              }
              onChange={(changes) => {
                const next = { ...inputs };
                for (const change of changes) next[change.code] = change.value;
                setInputs(next);
                const codes = changes.map((change) => change.code);
                clearRefused((item) => item.ref !== null && codes.includes(item.ref));
                edited();
              }}
            />
          )}
          {creating !== null ? (
            <AfterSaveCard title={t('variants')} text={t('create.variants-after-save')} />
          ) : (
            <VariantsSection
              configurable={configurable}
              rows={rows}
              fields={form.fields}
              axes={axes}
              defaultLocale={defaultLocale}
              max={product.maxVariants}
              published={published}
              publishedAxes={publishedAxes}
              maxAxes={maxAxes}
              canAddSizes={canAddSizes(product, form.fields)}
              addSizesBlocked={dirty || pending}
              refused={refused}
              productId={product.productId}
              galleryIds={imageIds}
              notices={notices.map((notice) => notice.variantId)}
              onChange={(next) => {
                setRows(next.rows);
                setAxes(next.axes);
                clearRefused((item) => rows.some((row) => row.variantId === item.ref));
                edited();
              }}
              onAddSizes={() => {
                setSizesRun((run) => run + 1);
                setSizesOpen(true);
              }}
            />
          )}
          <CertificationsSection
            product={product}
            csrfToken={csrfToken}
            permissionKeys={permissionKeys}
            marketName={marketName}
            justPublished={status === 'published' && product.published === null}
            onReload={onReload}
          />
          {creating !== null ? null : (
            <RelatedProductsCard productId={product.productId} csrfToken={csrfToken} />
          )}
        </div>
        <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-2">
          <OrganisationCard
            marketName={marketName}
            typeCode={product.typeCode}
            {...(creating === null
              ? {}
              : {
                  choice: {
                    types: creating.productTypes,
                    value: typeCode,
                    missing: typeMissing && typeCode === '',
                    disabled: pending,
                    selectRef: typeRef,
                    onChange: (value: string) => {
                      setTypeCode(value);
                      setTypeMissing(false);
                      setProblem((current) => (current?.key === 'type-missing' ? null : current));
                      edited();
                    },
                  },
                })}
          />
          {status === 'published' ? (
            <SellersCard
              sellerCount={product.offers.sellerCount}
              offerCount={product.offers.offerCount}
            />
          ) : null}
        </div>
      </div>
      <SaveBar
        count={dirty ? 1 : 0}
        summary={t(published ? 'bar.unsaved-changes' : 'bar.unsaved-product')}
        errorCount={refused.length}
        errorsSummary={t('bar.errors', { count: refused.length })}
        saving={pending}
        labels={{
          region: t('bar.region'),
          discard: t('bar.discard'),
          save: t(published ? 'bar.save-revision' : 'bar.save-draft'),
          // Every bar says "Saving…" while it saves, as the settings pages do.
          saving: root('settings.bar.saving'),
        }}
        onDiscard={discardChanges}
      />
    </form>
  );
}
