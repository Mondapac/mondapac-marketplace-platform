/** The retired attribute that repeated the product's own description (core group plan, phase 3). */
export const RETIRED_DESCRIPTION_ATTRIBUTE = 'description';

/**
 * An old `description` attribute value the form offers for the product's own description in one
 * locale: `fill` when the product description of that locale is empty (the form puts the text in,
 * for the seller to check), `differs` when both are filled with different texts (the form shows
 * the old text beside the description so the seller decides; nothing is merged).
 */
export interface DescriptionOffer {
  readonly locale: string;
  readonly text: string;
  readonly kind: 'fill' | 'differs';
}

const isObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const filled = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/**
 * The offers of a product's content (core group plan, phase 3). The `description` attribute is out
 * of every feature set, so its stored value is no longer a field of the form and a submit drops it
 * (CAT-10). Before that, each locale's old text is offered for the product description: as `fill`
 * when that is empty and `differs` when it holds another text. The same text twice (spaces at the
 * ends aside) needs nothing. While the form still lists the attribute (its set not yet upgraded)
 * there is no offer. Nothing is written: the offer takes effect only when the seller saves.
 */
export function retiredDescriptionOffers(
  fieldCodes: readonly string[],
  content: Readonly<Record<string, unknown>> | null | undefined,
): readonly DescriptionOffer[] {
  if (fieldCodes.includes(RETIRED_DESCRIPTION_ATTRIBUTE)) return [];
  const values = content?.['attributeValues'];
  if (!isObject(values)) return [];
  const old = values[RETIRED_DESCRIPTION_ATTRIBUTE];
  if (!isObject(old)) return [];
  const texts = isObject(content?.['texts']) ? content['texts'] : {};
  const offers: DescriptionOffer[] = [];
  for (const [locale, text] of Object.entries(old)) {
    if (!filled(text)) continue;
    const entry = texts[locale];
    const current = isObject(entry) ? entry['description'] : undefined;
    if (!filled(current)) {
      offers.push({ locale, text, kind: 'fill' });
    } else if (current.trim() !== text.trim()) {
      offers.push({ locale, text, kind: 'differs' });
    }
  }
  return offers;
}
