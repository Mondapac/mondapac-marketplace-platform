import { isShowcaseIconKey } from '@mondapac/ui/showcase-icons';
import { instantToLocal, localToInstant } from '../slides/zone-time.ts';
import {
  CARD_DETAILS,
  MAX_EXCLUDED,
  MAX_PINNED,
  MAX_ROWS,
  CATEGORY_LIMITS,
  PRODUCT_LIMITS,
  isRelatedSource,
  SUBTITLE_MAX,
  TITLE_MAX,
  type CardDetail,
  type ShowcaseConfig,
  type ShowcaseDetail,
  type ShowcaseItems,
  isPersonalSource,
} from './showcase-types.ts';
import {
  recurrenceBodyOf,
  recurrenceFormOf,
  recurrenceProblem,
  type RecurrenceForm,
} from './showcase-recurrence.ts';

// The showcase editor's form: what the admin types, the checks the panel makes before sending
// (the API checks everything again) and the body of `PUT storefront/admin/showcases/:id`. The parts
// of the settings the form does not edit (filters, fallback, a seller or page-context source) go
// back exactly as they came.

export interface ShowcaseForm {
  readonly internalName: string;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: string;
  readonly showAll: 'auto' | 'off' | 'path';
  readonly showAllPath: string;
  readonly sourceKind: string;
  readonly rankWindow: string;
  readonly categoryId: string;
  readonly includeSubcategories: boolean;
  readonly brandId: string;
  /** What shows when the main source finds too few: "" nothing, "kept" a kind the form does not edit. */
  readonly fallbackKind: string;
  readonly fallbackWindow: string;
  readonly fallbackTitle: string;
  readonly specialsOnly: boolean;
  readonly inStockOnly: boolean;
  /** Related sources: hide the row while the open product is sold out everywhere. */
  readonly hideWhenSoldOut: boolean;
  readonly order: string;
  readonly limit: string;
  readonly minimum: string;
  readonly perSellerLimit: string;
  readonly layout: string;
  readonly rows: string;
  readonly colourPreset: string;
  readonly colourBackground: string;
  readonly colourText: string;
  readonly cardSize: string;
  readonly card: Readonly<Record<CardDetail, boolean>>;
  readonly devices: string;
  readonly chosen: readonly string[];
  readonly pinned: readonly string[];
  readonly excluded: readonly string[];
  /** Local date and time in the editor's zone; "" is no limit. */
  readonly startsAt: string;
  readonly endsAt: string;
  /** Repeat weekly (phase 5); sent with the window before the first publish. */
  readonly recurrence: RecurrenceForm;
}

export type FormField =
  | 'internalName'
  | 'title'
  | 'subtitle'
  | 'showAllPath'
  | 'source'
  | 'limit'
  | 'minimum'
  | 'perSellerLimit'
  | 'rows'
  | 'fallbackTitle'
  | 'colour'
  | 'pinned'
  | 'excluded'
  | 'chosen'
  | 'window'
  | 'repeat'
  | 'order';

export type FieldCode =
  | 'required'
  | 'too-long'
  | 'number'
  | 'range'
  | 'format'
  | 'contrast'
  | 'too-many'
  | 'order'
  | 'needs-specials'
  | 'not-allowed'
  | 'days'
  | 'time'
  | 'same'
  | 'needs-end'
  | 'needs-start'
  | 'unreadable'
  | 'invalid';
export type FieldErrors = Partial<Record<FormField, FieldCode>>;

const NO_CARD = Object.fromEntries(CARD_DETAILS.map((key) => [key, true])) as Record<
  CardDetail,
  boolean
>;

const emptyItems: ShowcaseItems = { chosen: [], pinned: [], excluded: [] };

/** The fallback sources the form edits; any other kind the API holds is kept as it is. */
export const FORM_FALLBACK_SOURCES = [
  'specials',
  'bestsellers',
  'new-arrivals',
  'top-rated',
] as const;

/**
 * The fallbacks a related source may use (design v2): the complement of "bought together" is the
 * same seller's products, never a substitute ("similar"). Offered only beside a related source.
 */
export const relatedFallbacksOf = (sourceKind: string): readonly string[] =>
  sourceKind === 'bought-together'
    ? ['same-brand', 'same-seller']
    : isRelatedSource(sourceKind)
      ? ['similar', 'same-brand', 'same-seller']
      : [];

/** The fallback kind a form keeps when its source changes: a related one only beside a related source. */
export const fallbackAfterSourceChange = (fallbackKind: string, sourceKind: string): string =>
  isRelatedSource(fallbackKind) && !relatedFallbacksOf(sourceKind).includes(fallbackKind)
    ? ''
    : fallbackKind;

const fallbackOf = (config: ShowcaseConfig | null) =>
  (config?.fallback ?? null) as {
    source: { kind: string; window?: string };
    title: string | null;
  } | null;
const fallbackSource = (config: ShowcaseConfig | null) => fallbackOf(config)?.source ?? null;
const fallbackKindOf = (config: ShowcaseConfig | null): string => {
  const source = fallbackSource(config);
  if (source === null) return '';
  return (FORM_FALLBACK_SOURCES as readonly string[]).includes(source.kind) ||
    isRelatedSource(source.kind)
    ? source.kind
    : 'kept';
};
const filtersOf = (config: ShowcaseConfig | null) =>
  (config?.filters ?? {}) as { specialsOnly?: boolean; inStockOnly?: boolean };

/** The form for a showcase as the API sent it: its draft, else its live version. */
export function formOf(detail: ShowcaseDetail, zone: string): ShowcaseForm {
  const version = detail.draft ?? detail.live;
  const config = version?.config ?? null;
  const items = version?.items ?? emptyItems;
  const source = config?.source;
  const colour = config?.colour;
  return {
    internalName: detail.internalName,
    title: config?.title ?? '',
    subtitle: config?.subtitle ?? '',
    // A stored name the catalogue no longer has reads as None (the safe fallback).
    icon: isShowcaseIconKey(config?.icon) ? config.icon : 'none',
    showAll: config?.showAll.kind ?? 'auto',
    showAllPath: config?.showAll.kind === 'path' ? config.showAll.path : '',
    sourceKind: source?.kind ?? 'bestsellers',
    rankWindow: source?.window ?? '30d',
    categoryId: source?.categoryId ?? '',
    includeSubcategories: source?.includeSubcategories ?? true,
    brandId: source?.brandId ?? '',
    fallbackKind: fallbackKindOf(config),
    fallbackWindow: fallbackSource(config)?.window ?? '30d',
    fallbackTitle: fallbackOf(config)?.title ?? '',
    specialsOnly: filtersOf(config).specialsOnly === true,
    inStockOnly: filtersOf(config).inStockOnly !== false,
    hideWhenSoldOut: config?.hideWhenSoldOut ?? source?.kind === 'bought-together',
    order: config?.order ?? 'source',
    limit: String(config?.limit ?? 12),
    minimum: String(config?.minimum ?? 4),
    perSellerLimit: config?.perSellerLimit == null ? '' : String(config.perSellerLimit),
    layout: config?.layout ?? 'carousel',
    rows: config?.rows == null ? '1' : String(config.rows),
    colourPreset: colour?.preset ?? 'plain',
    colourBackground: colour?.preset === 'custom' ? colour.background : '',
    colourText: colour?.preset === 'custom' ? colour.text : 'auto',
    cardSize: config?.cardSize ?? 'regular',
    card: config?.card ?? NO_CARD,
    devices: config?.devices ?? 'all',
    chosen: [...items.chosen],
    pinned: [...items.pinned],
    excluded: [...items.excluded],
    startsAt: detail.startsAt == null ? '' : instantToLocal(detail.startsAt, zone),
    endsAt: detail.endsAt == null ? '' : instantToLocal(detail.endsAt, zone),
    recurrence: recurrenceFormOf(detail.recurrence),
  };
}

export const sameForm = (a: ShowcaseForm, b: ShowcaseForm): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

const HEX = /^#[0-9A-Fa-f]{6}$/u;
const whole = (text: string): number | null =>
  /^\d{1,4}$/u.test(text.trim()) ? Number(text.trim()) : null;
const count = (text: string): number => [...text.trim()].length;

/** The layouts that show a number of rows. */
export const hasRows = (layout: string): boolean => layout === 'grid' || layout === 'ranked-list';

/** Which settings the chosen source asks for. */
export const sourceNeeds = (kind: string, content: string = 'product') =>
  content === 'product'
    ? {
        window: kind === 'bestsellers',
        category: kind === 'category',
        brand: kind === 'brand',
        items: kind === 'chosen',
      }
    : {
        // Brand and category showcases: best selling takes a window, a category's subcategories
        // take the parent category, and a hand-made list takes the chosen brands or categories.
        window: kind === 'bestselling',
        category: kind === 'subcategories',
        brand: false,
        items: kind === 'chosen',
      };

/** The panel's own checks; an empty answer means the form may be sent. */
export function validate(form: ShowcaseForm, zone: string, content: string): FieldErrors {
  const found: { -readonly [K in FormField]?: FieldCode } = {};
  const product = content === 'product';
  const name = form.internalName.trim();
  if (name === '') found.internalName = 'required';
  else if (count(name) > 80) found.internalName = 'too-long';
  if (count(form.title) > TITLE_MAX) found.title = 'too-long';
  if (count(form.subtitle) > SUBTITLE_MAX) found.subtitle = 'too-long';
  if (count(form.fallbackTitle) > TITLE_MAX) found.fallbackTitle = 'too-long';
  if (form.showAll === 'path' && !/^\/[^\s]*$/u.test(form.showAllPath.trim())) {
    found.showAllPath = 'format';
  }
  const needs = sourceNeeds(form.sourceKind, content);
  if (needs.category && form.categoryId === '') found.source = 'required';
  if (needs.brand && form.brandId === '') found.source = 'required';
  const limit = whole(form.limit);
  const max = content === 'category' ? CATEGORY_LIMITS.max : PRODUCT_LIMITS.max;
  if (limit === null) found.limit = 'number';
  else if (limit < PRODUCT_LIMITS.min || limit > max) found.limit = 'range';
  const minimum = whole(form.minimum);
  if (minimum === null) found.minimum = 'number';
  else if (minimum < 1 || (limit !== null && minimum > limit)) found.minimum = 'range';
  if (product && form.perSellerLimit.trim() !== '') {
    const per = whole(form.perSellerLimit);
    if (per === null) found.perSellerLimit = 'number';
    else if (per < 1 || per > PRODUCT_LIMITS.max) found.perSellerLimit = 'range';
  }
  if (hasRows(form.layout)) {
    const rows = whole(form.rows);
    if (rows === null) found.rows = 'number';
    else if (rows < 1 || rows > MAX_ROWS) found.rows = 'range';
  }
  if (form.colourPreset === 'custom') {
    if (
      !HEX.test(form.colourBackground) ||
      (form.colourText !== 'auto' && !HEX.test(form.colourText))
    ) {
      found.colour = 'format';
    }
  }
  if (form.pinned.length > MAX_PINNED) found.pinned = 'too-many';
  if (form.excluded.length > MAX_EXCLUDED) found.excluded = 'too-many';
  if (needs.items && form.chosen.length === 0) found.chosen = 'required';
  if (form.order === 'ending-soonest' && form.sourceKind !== 'specials') {
    found.order = 'needs-specials';
  }
  if (form.order !== 'source' && form.layout === 'ranked-list') found.order = 'not-allowed';
  if (form.startsAt !== '' && localToInstant(form.startsAt, zone) === null) found.window = 'format';
  if (form.endsAt !== '' && localToInstant(form.endsAt, zone) === null) found.window = 'format';
  const repeat = recurrenceProblem(form.recurrence, form);
  if (repeat !== null) found.repeat = repeat;
  if (isPersonalSource(form.sourceKind) && !['carousel', 'grid'].includes(form.layout)) {
    found.source = 'not-allowed';
  }
  return found;
}

/** The settings a personal source sets aside on save (kept in the form until then). */
export type SetAside = 'per-seller' | 'order' | 'filters' | 'fallback' | 'pinned' | 'excluded';

export function personalSetAside(form: ShowcaseForm, base: ShowcaseConfig | null): SetAside[] {
  const out: SetAside[] = [];
  if (form.perSellerLimit.trim() !== '') out.push('per-seller');
  if (form.order !== 'source') out.push('order');
  const kept = (base?.filters ?? {}) as Record<string, unknown>;
  const narrowed = ['categoryId', 'brandId', 'sellerId', 'priceMin', 'priceMax'].some(
    (key) => kept[key] != null,
  );
  if (narrowed || form.specialsOnly || !form.inStockOnly || kept.includeSubcategories === false) {
    out.push('filters');
  }
  if (form.fallbackKind !== '') out.push('fallback');
  if (form.pinned.length > 0) out.push('pinned');
  if (form.excluded.length > 0) out.push('excluded');
  return out;
}

export const hasErrors = (errors: FieldErrors): boolean => Object.keys(errors).length > 0;

function fallbackConfig(form: ShowcaseForm, base: ShowcaseConfig): ShowcaseConfig['fallback'] {
  if (form.fallbackKind === '') return null;
  if (form.fallbackKind === 'kept') return base.fallback;
  const title = form.fallbackTitle.trim();
  return {
    source:
      form.fallbackKind === 'bestsellers'
        ? { kind: 'bestsellers', window: form.fallbackWindow }
        : { kind: form.fallbackKind },
    title: title === '' ? null : title,
  };
}

/** The settings the form puts back into the stored ones. */
function configOf(form: ShowcaseForm, base: ShowcaseConfig, content: string): ShowcaseConfig {
  const product = content === 'product';
  const needs = sourceNeeds(form.sourceKind, content);
  const source =
    base.source.kind === form.sourceKind &&
    (form.sourceKind === 'seller' || form.sourceKind === 'page-context')
      ? base.source
      : needs.window
        ? { kind: form.sourceKind, window: form.rankWindow as ShowcaseConfig['source']['window'] }
        : needs.category
          ? product
            ? {
                kind: 'category',
                categoryId: form.categoryId,
                includeSubcategories: form.includeSubcategories,
              }
            : { kind: 'subcategories', categoryId: form.categoryId }
          : needs.brand
            ? { kind: 'brand', brandId: form.brandId }
            : { kind: form.sourceKind };
  const per = form.perSellerLimit.trim();
  // The sold-out switch belongs to related rows only; "bought together" always hides (nothing to add).
  const rest = Object.fromEntries(
    Object.entries(base).filter(([key]) => key !== 'hideWhenSoldOut'),
  ) as unknown as ShowcaseConfig;
  const related = product && isRelatedSource(form.sourceKind);
  // A personal source takes the default filters and order, no per-seller limit and no fallback.
  if (product && isPersonalSource(form.sourceKind)) {
    return {
      ...configOf({ ...form, sourceKind: 'specials' }, base, content),
      source: { kind: form.sourceKind },
      order: 'source',
      perSellerLimit: null,
      // The API takes only the default filters here (nothing kept from an earlier source).
      filters: {
        categoryId: null,
        includeSubcategories: true,
        brandId: null,
        sellerId: null,
        priceMin: null,
        priceMax: null,
        specialsOnly: false,
        inStockOnly: true,
      },
      fallback: null,
    };
  }
  return {
    ...rest,
    ...(related
      ? { hideWhenSoldOut: form.sourceKind === 'bought-together' || form.hideWhenSoldOut }
      : {}),
    title: form.title.trim() === '' ? null : form.title.trim(),
    subtitle: form.subtitle.trim() === '' ? null : form.subtitle.trim(),
    icon: form.icon as ShowcaseConfig['icon'],
    showAll:
      form.showAll === 'path'
        ? { kind: 'path', path: form.showAllPath.trim() }
        : { kind: form.showAll },
    source,
    order: form.order as ShowcaseConfig['order'],
    limit: Number(form.limit),
    minimum: Number(form.minimum),
    perSellerLimit: product && per !== '' ? Number(per) : null,
    filters: product
      ? { ...(base.filters ?? {}), specialsOnly: form.specialsOnly, inStockOnly: form.inStockOnly }
      : null,
    fallback: product ? fallbackConfig(form, base) : null,
    layout: form.layout as ShowcaseConfig['layout'],
    rows: hasRows(form.layout) ? Number(form.rows) : null,
    colour:
      form.colourPreset === 'custom'
        ? {
            preset: 'custom',
            background: form.colourBackground.toUpperCase(),
            text: form.colourText === 'auto' ? 'auto' : form.colourText.toUpperCase(),
          }
        : { preset: form.colourPreset as 'plain' },
    cardSize: form.cardSize as ShowcaseConfig['cardSize'],
    card: product ? form.card : null,
    devices: form.devices as ShowcaseConfig['devices'],
  };
}

/**
 * The body of a save. `window` goes along only before the first publish (a published showcase
 * changes its window with its own command). Null when a date cannot be read.
 */
export function requestOf(
  form: ShowcaseForm,
  detail: ShowcaseDetail,
  zone: string,
): Record<string, unknown> | null {
  const loaded = detail.draft ?? detail.live;
  const base = loaded?.config;
  if (loaded == null || base == null) return null;
  const body: Record<string, unknown> = {
    // The version this form was read from: a save after someone else's is refused (409).
    updatedAt: loaded.updatedAt,
    internalName: form.internalName.trim(),
    config: configOf(form, base, detail.content),
    chosen: sourceNeeds(form.sourceKind, detail.content).items ? form.chosen : [],
    // A personal source takes no pins or exclusions (each buyer's own products).
    pinned: isPersonalSource(form.sourceKind) ? [] : form.pinned,
    excluded: isPersonalSource(form.sourceKind) ? [] : form.excluded,
  };
  if (detail.live === null) {
    const starts = form.startsAt === '' ? null : localToInstant(form.startsAt, zone);
    const ends = form.endsAt === '' ? null : localToInstant(form.endsAt, zone);
    if ((form.startsAt !== '' && starts === null) || (form.endsAt !== '' && ends === null)) {
      return null;
    }
    body.window = { startsAt: starts, endsAt: ends, recurrence: recurrenceBodyOf(form.recurrence) };
  }
  return body;
}

const API_FIELDS: Readonly<Record<string, FormField>> = {
  internalName: 'internalName',
  'config.title': 'title',
  'config.subtitle': 'subtitle',
  'config.showAll.path': 'showAllPath',
  'config.showAll': 'showAllPath',
  'config.source': 'source',
  'config.source.categoryId': 'source',
  'config.source.brandId': 'source',
  'config.source.window': 'source',
  'config.limit': 'limit',
  'config.minimum': 'minimum',
  'config.perSellerLimit': 'perSellerLimit',
  'config.fallback.title': 'fallbackTitle',
  'config.rows': 'rows',
  'config.colour': 'colour',
  'config.colour.background': 'colour',
  'config.colour.text': 'colour',
  'config.order': 'order',
  pinned: 'pinned',
  excluded: 'excluded',
  chosen: 'chosen',
  window: 'window',
  'window.startsAt': 'window',
  'window.endsAt': 'window',
  'window.recurrence': 'repeat',
  'window.recurrence.preset': 'repeat',
  'window.recurrence.days': 'repeat',
  'window.recurrence.from': 'repeat',
  'window.recurrence.to': 'repeat',
};

const API_CODES: Readonly<Record<string, FieldCode>> = {
  required: 'required',
  'too-long': 'too-long',
  type: 'number',
  range: 'range',
  format: 'format',
  contrast: 'contrast',
  'needs-specials': 'needs-specials',
  'not-allowed': 'not-allowed',
  'required-with-recurrence': 'needs-end',
  'required-with-preset': 'needs-start',
  'same-as-from': 'same',
  duplicate: 'days',
  unreadable: 'unreadable',
};

/** What the API refused, as marks on the form's fields; a problem on no field is `other`. */
export function mapProblems(
  problems: readonly { readonly path: string; readonly code: string }[],
): { fields: FieldErrors; other: number } {
  const fields: { -readonly [K in FormField]?: FieldCode } = {};
  let other = 0;
  for (const problem of problems) {
    const field = API_FIELDS[problem.path.replace(/\[\d+\]/gu, '')];
    if (field === undefined) other += 1;
    else if (fields[field] === undefined) fields[field] = API_CODES[problem.code] ?? 'invalid';
  }
  return { fields, other };
}
