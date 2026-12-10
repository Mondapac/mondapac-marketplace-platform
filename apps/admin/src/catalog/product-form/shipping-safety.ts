/**
 * Shipping and safety of a product (core group plan, phase 1): two fixed product fields, not
 * attributes. The codes are the shared kernel's `STORAGE_TEMPERATURES` and
 * `DANGEROUS_GOODS_CLASSES` (the API refuses any other); the panel keeps its own copy because it
 * does not import the kernel.
 */
export const STORAGE_TEMPERATURES = ['ambient', 'chilled', 'frozen'] as const;
export const DANGEROUS_GOODS_CLASSES = [
  'none',
  'lithium-batteries',
  'aerosol',
  'flammable',
  'corrosive',
  'other',
] as const;

const read = (
  content: Readonly<Record<string, unknown>> | undefined,
  key: string,
  codes: readonly string[],
): string => {
  const raw = content?.[key];
  return typeof raw === 'string' && codes.includes(raw) ? raw : '';
};

/** The draft's storage temperature, or '' when it has none (or one this panel does not know). */
export const storageTemperatureOf = (content: Readonly<Record<string, unknown>> | undefined) =>
  read(content, 'storageTemperature', STORAGE_TEMPERATURES);

/** The draft's dangerous-goods class, or '' when it has none. */
export const dangerousGoodsOf = (content: Readonly<Record<string, unknown>> | undefined) =>
  read(content, 'dangerousGoods', DANGEROUS_GOODS_CLASSES);

/**
 * The content with both fields set; an empty one is removed, so a draft that never had it is sent
 * back as it was. The input is not changed.
 */
export function withShippingSafety(
  content: Record<string, unknown>,
  fields: { readonly storageTemperature: string; readonly dangerousGoods: string },
): Record<string, unknown> {
  const next = { ...content };
  for (const [key, value] of Object.entries(fields)) {
    if (value === '') delete next[key];
    else next[key] = value;
  }
  return next;
}
