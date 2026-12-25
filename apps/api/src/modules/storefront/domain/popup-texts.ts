import { icuLiteral, wordsOf, type PageText } from './page-texts';
import {
  BENEFIT_MAX,
  BODY_MAX,
  CTA_MAX,
  DESCRIPTION_MAX,
  EYEBROW_MAX,
  HEADLINE_MAX,
  type PopupContent,
} from './popups';

// The translation of a popup's words (popup upgrade design v3, PR 4.3), like a slider's. The admin
// writes a popup in English; each of its words becomes a translatable text of the languages module,
// under one prefix per popup. Buyers read a Reviewed translation; anything else shows the English
// (john, 23 Dec 2026). The offer's big number and terms are not here: nobody types them. Pure.

/** The key prefix of one popup's texts. `p-` keeps the name starting with a letter (key rule). */
export const popupTextPrefix = (popupId: string): string => `page.p-${popupId}.`;

/** The parts of a popup that are translated, after its prefix. */
export const POPUP_TEXT_PARTS = [
  'eyebrow',
  'headline',
  'body',
  'button',
  'dismiss',
  'alt',
  /** Of a picture-only popup, whose only other word is `dismiss`. */
  'description',
  /** Of a sign-up form (three lines at most), by their place. */
  'benefit-1',
  'benefit-2',
  'benefit-3',
] as const;
type PopupTextPart = (typeof POPUP_TEXT_PARTS)[number];

/** The most characters of a picture's description (`parseImage` in ./fields). */
const ALT_MAX = 160;

const LIMITS: Readonly<Record<PopupTextPart, number>> = {
  eyebrow: EYEBROW_MAX,
  headline: HEADLINE_MAX,
  body: BODY_MAX,
  button: CTA_MAX,
  dismiss: CTA_MAX,
  alt: ALT_MAX,
  description: DESCRIPTION_MAX,
  'benefit-1': BENEFIT_MAX,
  'benefit-2': BENEFIT_MAX,
  'benefit-3': BENEFIT_MAX,
};
const BENEFIT_PARTS = ['benefit-1', 'benefit-2', 'benefit-3'] as const;

const keyOf = (popupId: string, part: PopupTextPart): string =>
  `${popupTextPrefix(popupId)}${part}`;

const englishOf = (content: PopupContent): Readonly<Record<PopupTextPart, string | null>> => ({
  eyebrow: content.eyebrow,
  headline: content.headline,
  body: content.body,
  button: content.ctaLabel,
  dismiss: content.dismissLabel,
  alt: content.image === null || content.image.decorative ? null : content.image.alt,
  description: content.picture?.description ?? null,
  'benefit-1': content.benefits[0] ?? null,
  'benefit-2': content.benefits[1] ?? null,
  'benefit-3': content.benefits[2] ?? null,
});

/** Every word of a popup's version as translatable texts (ICU literals). */
export function popupTextsOf(popupId: string, content: PopupContent): PageText[] {
  const english = englishOf(content);
  return POPUP_TEXT_PARTS.flatMap((part) => {
    const text = english[part];
    return text === null || text.trim() === ''
      ? []
      : [{ key: keyOf(popupId, part), english: icuLiteral(text) }];
  });
}

/**
 * The content in the buyer's language: each Reviewed translation that is plain and fits (twice the
 * English limit at most), else the English. `translated` null: the English.
 */
export function popupWordsIn(
  popupId: string,
  content: PopupContent,
  translated: Readonly<Record<string, string>> | null,
): PopupContent {
  if (translated === null) return content;
  const say = <T extends string | null>(part: PopupTextPart, text: T): T | string =>
    text === null ? text : wordsOf(translated, keyOf(popupId, part), text, LIMITS[part]);
  const { image, picture } = content;
  return {
    ...content,
    eyebrow: say('eyebrow', content.eyebrow),
    headline: say('headline', content.headline),
    body: say('body', content.body),
    benefits: content.benefits.map((text, index) => {
      const part = BENEFIT_PARTS[index];
      return part === undefined ? text : say(part, text);
    }),
    ctaLabel: say('button', content.ctaLabel),
    dismissLabel: say('dismiss', content.dismissLabel),
    image: image === null || image.decorative ? image : { ...image, alt: say('alt', image.alt) },
    picture:
      picture === null
        ? null
        : { ...picture, description: say('description', picture.description) },
  };
}

/** The most characters of a product's name in the terms line (the site takes 300 in all). */
const PRODUCT_NAME_MAX = 120;

/** A product's name as plain text (the buyer site refuses a text with markup). */
export function plainProductName(name: string): string {
  const plain = [...name.replace(/[<>]/gu, ' ').replace(/\s+/gu, ' ').trim()];
  return plain.length > PRODUCT_NAME_MAX
    ? `${plain.slice(0, PRODUCT_NAME_MAX - 1).join('')}…`
    : plain.join('');
}
