import { isMeasureValue, measureUnit } from '@mondapac/shared-kernel';

/** The stored value of a measure: a plain decimal in the base unit. */
const MEASURE_TEXT = /^(0|[1-9]\d{0,11})(\.\d{1,9})?$/;
import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import type { ClaimCheckedFieldId } from './claim-checked-fields';

/**
 * The texts of a working copy and the closed shape that holds them (catalog design 6.1, 6.2):
 * the draft is checked field by field, so the check must find every string the draft would
 * store. The shape is closed: a key, a locale or a nesting the draft does not know is refused as
 * a whole (`working-copy.invalid-content`), never skipped, so no text can sit where the check does
 * not look. Pure functions, no I/O.
 */

/** One step of a path: a key, or the variant with this id (the array order may change). */
export type DraftStep = string | { readonly variantId: string };

/** A checked text of the draft and the place where a refused one is put back. */
export interface DraftText {
  readonly field: ClaimCheckedFieldId;
  readonly ref: string | null;
  readonly locale: string;
  readonly text: string;
  /** The value to keep or restore as a unit: a string, or a whole attribute value. */
  readonly path: readonly DraftStep[];
}

/** A code, an id or a locale key as the draft may hold it: bounded, no free text. */
const KEY = /^[A-Za-z0-9_-]{1,64}$/;
/** Names every object already has; a code or id with one would read or write the prototype. */
const RESERVED_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
const isKey = (value: string): boolean => KEY.test(value) && !RESERVED_KEYS.has(value);
const MAX_LIST = 500;
const TOP_KEYS = [
  'texts',
  'categoryIds',
  'topicIds',
  'taxCategoryCode',
  'taxReason',
  'storageTemperature',
  'dangerousGoods',
  'attributeValues',
  'variants',
  'variantAxes',
  'imageIds',
];
/** The longest tax reason a draft holds; the freeze asks for 10 to 500 characters. */
const TAX_REASON_DRAFT_MAX = 1000;
const TEXT_KEYS = ['name', 'shortDescription', 'description'] as const;
/** The keys of one draft variant: its id, options and the per-variant fields (V4). */
const VARIANT_DRAFT_KEYS = [
  'variantId',
  'optionValues',
  'gtin',
  'shippingWeightGrams',
  'shippingLengthMm',
  'shippingWidthMm',
  'shippingHeightMm',
  'netQuantity',
  'imageIds',
];
/** A typed GTIN is at most this long (digits, spaces, hyphens); the value is checked at freeze. */
const GTIN_INPUT_MAX = 32;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type Invalid = { readonly code: 'working-copy.invalid-content' };
const invalid: Result<never, Invalid> = err({ code: 'working-copy.invalid-content' });

function closedKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

/** Types only; the freeze checks values (check digit, range, gallery membership). */
function variantFieldsFit(variant: Record<string, unknown>): boolean {
  const gtin = variant['gtin'];
  if (
    gtin !== undefined &&
    gtin !== null &&
    (typeof gtin !== 'string' || gtin.length > GTIN_INPUT_MAX)
  ) {
    return false;
  }
  for (const key of [
    'shippingWeightGrams',
    'shippingLengthMm',
    'shippingWidthMm',
    'shippingHeightMm',
  ]) {
    const value = variant[key];
    if (value !== undefined && value !== null && typeof value !== 'number') return false;
  }
  // Net quantity (core group phase 2): `{ amount, unit }` and nothing else; the freeze checks the
  // range and the unit list.
  const net = variant['netQuantity'];
  if (net !== undefined && net !== null) {
    if (!isObject(net) || !closedKeys(net, ['amount', 'unit'])) return false;
    if (typeof net['amount'] !== 'number' || typeof net['unit'] !== 'string') return false;
    if (!isKey(net['unit'])) return false;
  }
  const images = variant['imageIds'];
  return images === undefined || images === null || idList(images);
}

function idList(value: unknown): boolean {
  return (
    value === undefined ||
    (Array.isArray(value) &&
      value.length <= MAX_LIST &&
      value.every((item) => typeof item === 'string' && KEY.test(item)))
  );
}

/**
 * The draft without any variant `labels` (variants V2, transition rule). Labels are built by the
 * server at revision build time, so a label a client still sends is dropped before the draft is
 * checked and stored, not refused: an older seller form keeps saving while the new one rolls out.
 * Nothing else changes; the input is not modified.
 */
export function withoutVariantLabels(
  content: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const variants = content['variants'];
  if (!Array.isArray(variants)) return { ...content };
  return {
    ...content,
    variants: (variants as unknown[]).map((variant) => {
      if (!isObject(variant) || !Object.hasOwn(variant, 'labels')) return variant;
      const { labels: _dropped, ...rest } = variant;
      void _dropped;
      return rest;
    }),
  };
}

/**
 * Walks a draft and answers every checked text with its place, or `working-copy.invalid-content`
 * when the draft holds anything the closed shape does not name. `defaultLocale` is the locale of
 * a text that is not localizable. A variant label is built by the server (variants V2), so a
 * seller's draft (`source` `draft`, the default) refuses a `labels` key; a frozen revision
 * (`source` `revision`) carries the built labels and they are checked like any customer text.
 */
export function draftTextsOf(
  content: Readonly<Record<string, unknown>>,
  supportedLocales: readonly string[],
  defaultLocale: string,
  source: 'draft' | 'revision' = 'draft',
): Result<DraftText[], Invalid> {
  const found: DraftText[] = [];
  if (!closedKeys(content, TOP_KEYS)) return invalid;
  if (!idList(content['categoryIds']) || !idList(content['imageIds'])) return invalid;
  if (!idList(content['topicIds'])) return invalid;
  if (!idList(content['variantAxes'])) return invalid;
  const tax = content['taxCategoryCode'];
  if (tax !== undefined && (typeof tax !== 'string' || !isKey(tax))) return invalid;
  // Why the tax category differs from the category's (tax section PR 1.4): the reviewer reads it, a
  // customer never does, so it is no claim text. Half-typed text is kept; the freeze checks it.
  const taxReason = content['taxReason'];
  if (
    taxReason !== undefined &&
    taxReason !== null &&
    (typeof taxReason !== 'string' || taxReason.length > TAX_REASON_DRAFT_MAX)
  ) {
    return invalid;
  }
  // Shipping and safety (core group phase 1): a code or null; the freeze checks the list.
  for (const key of ['storageTemperature', 'dangerousGoods']) {
    const code = content[key];
    if (code !== undefined && code !== null && (typeof code !== 'string' || !isKey(code))) {
      return invalid;
    }
  }

  const texts = content['texts'];
  if (texts !== undefined) {
    if (!isObject(texts)) return invalid;
    for (const [locale, entry] of Object.entries(texts)) {
      if (!supportedLocales.includes(locale) || !isObject(entry) || !closedKeys(entry, TEXT_KEYS)) {
        return invalid;
      }
      for (const key of TEXT_KEYS) {
        const value = entry[key];
        if (value === undefined || value === null) continue;
        if (typeof value !== 'string') return invalid;
        found.push({
          field:
            key === 'name'
              ? 'product.name'
              : key === 'shortDescription'
                ? 'product.short-description'
                : 'product.description',
          ref: null,
          locale,
          text: value,
          path: ['texts', locale, key],
        });
      }
    }
  }

  const attributes = content['attributeValues'];
  if (attributes !== undefined) {
    if (!isObject(attributes) || Object.keys(attributes).length > MAX_LIST) return invalid;
    for (const [code, value] of Object.entries(attributes)) {
      if (!isKey(code)) return invalid;
      const path = ['attributeValues', code];
      const place = (locale: string, text: string): DraftText => ({
        field: 'product.attribute-text-value',
        ref: code,
        locale,
        text,
        path,
      });
      if (typeof value === 'string') found.push(place(defaultLocale, value));
      else if (value === null || typeof value === 'number' || typeof value === 'boolean') continue;
      // A measure is a number with a unit, not text: nothing in it reaches the claim-text check.
      else if (isMeasureValue(value) && MEASURE_TEXT.test(value.value) && measureUnit(value.unit))
        continue;
      else if (Array.isArray(value)) {
        if (value.length > MAX_LIST || !value.every((item) => typeof item === 'string')) {
          return invalid;
        }
        for (const item of value) found.push(place(defaultLocale, item));
      } else if (isObject(value)) {
        for (const [locale, text] of Object.entries(value)) {
          if (!supportedLocales.includes(locale) || typeof text !== 'string') return invalid;
          found.push(place(locale, text));
        }
      } else return invalid;
    }
  }

  const variants = content['variants'];
  if (variants !== undefined) {
    if (!Array.isArray(variants) || variants.length > MAX_LIST) return invalid;
    const seenIds = new Set<string>();
    for (const variant of variants as unknown[]) {
      if (
        !isObject(variant) ||
        !closedKeys(
          variant,
          source === 'revision' ? [...VARIANT_DRAFT_KEYS, 'labels'] : VARIANT_DRAFT_KEYS,
        )
      ) {
        return invalid;
      }
      const variantId = variant['variantId'];
      if (typeof variantId !== 'string' || !isKey(variantId)) return invalid;
      // A path names a variant by id, so a repeated id would hide the second one's texts from the check.
      if (seenIds.has(variantId)) return invalid;
      seenIds.add(variantId);
      if (!variantFieldsFit(variant)) return invalid;
      const options = variant['optionValues'];
      if (options !== undefined) {
        if (!isObject(options)) return invalid;
        for (const [code, option] of Object.entries(options)) {
          if (!isKey(code) || typeof option !== 'string' || !isKey(option)) return invalid;
        }
      }
      const labels = variant['labels'];
      if (labels !== undefined) {
        if (!isObject(labels)) return invalid;
        for (const [locale, label] of Object.entries(labels)) {
          if (!supportedLocales.includes(locale) || typeof label !== 'string') return invalid;
          found.push({
            field: 'product.variant-label',
            ref: variantId,
            locale,
            text: label,
            path: ['variants', { variantId }, 'labels', locale],
          });
        }
      }
    }
  }
  return ok(found);
}

function child(parent: unknown, step: DraftStep): unknown {
  if (typeof step === 'string')
    return isObject(parent) && Object.hasOwn(parent, step) ? parent[step] : undefined;
  return Array.isArray(parent)
    ? (parent as unknown[]).find((item) => isObject(item) && item['variantId'] === step.variantId)
    : undefined;
}

/** The value at `path`, or `undefined` when the draft has nothing there. */
export function valueAt(content: unknown, path: readonly DraftStep[]): unknown {
  return path.reduce<unknown>((node, step) => child(node, step), content);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** The texts whose value differs from the stored draft's at the same place, or is new. */
export function changedTexts(
  content: Readonly<Record<string, unknown>>,
  texts: readonly DraftText[],
  stored: Readonly<Record<string, unknown>> | null,
): DraftText[] {
  if (stored === null) return [...texts];
  return texts.filter((text) => !same(valueAt(content, text.path), valueAt(stored, text.path)));
}

/**
 * A copy of the draft in which each refused place keeps its last saved value, or has none when
 * nothing was saved there: a refused text is never written (design 6.1). The input is not
 * changed. `null` when a refused place cannot be found (the caller then refuses the whole save).
 */
export function restoreRefused(
  content: Readonly<Record<string, unknown>>,
  stored: Readonly<Record<string, unknown>> | null,
  refused: readonly (readonly DraftStep[])[],
): Record<string, unknown> | null {
  const copy = JSON.parse(JSON.stringify(content)) as Record<string, unknown>;
  for (const path of refused) {
    const last = path[path.length - 1];
    // A place that cannot be found is never skipped: the refused text would then be written.
    if (last === undefined || typeof last !== 'string') return null; // a variant step is never the last one
    const parent = valueAt(copy, path.slice(0, -1));
    const before = stored === null ? undefined : valueAt(stored, path);
    if (!isObject(parent)) return null;
    if (before === undefined) delete parent[last];
    else parent[last] = JSON.parse(JSON.stringify(before)) as unknown;
  }
  return copy;
}
