import { icuLiteral, wordsOf, type PageText } from './page-texts';
import { SLIDER_LIMITS, type SliderDocument, type SliderSlide } from './sliders';

// The translation of a slider's words (slider design v5, section 9, PR 4.2). The admin writes a
// slide in English; each of its words becomes a translatable text of the languages module, under
// one prefix per slider, like the mega menus' texts. Translators see the published version only,
// so a draft's new words never reach them (or change a Reviewed translation) before a publish.
// Buyers read a Reviewed translation; anything else shows the English. A picture made for the
// buyer's language carries its own description, so that one is never translated. Pure.

/**
 * The key prefix of one slider's texts. `s-` keeps the name starting with a letter, as the key
 * rule asks; a slider's name can change, its id not.
 */
export const sliderTextPrefix = (sliderId: string): string => `page.s-${sliderId}.`;

/** The key of the section title above a Peek or Cards row (PR 2.1). */
export const sliderTitleKey = (sliderId: string): string => `${sliderTextPrefix(sliderId)}title`;

/** The section title in the buyer's language, or the English. */
export function sliderTitleIn(
  sliderId: string,
  title: string,
  translated: Readonly<Record<string, string>> | null,
): string {
  return wordsOf(translated, sliderTitleKey(sliderId), title, SLIDER_LIMITS.title);
}

/** The parts of a slide that are translated, after `<prefix><slide id>.`. */
export const SLIDE_TEXT_PARTS = ['label', 'headline', 'text', 'button', 'alt'] as const;
type SlideTextPart = (typeof SLIDE_TEXT_PARTS)[number];

const keyOf = (sliderId: string, slideId: string, part: SlideTextPart): string =>
  `${sliderTextPrefix(sliderId)}${slideId}.${part}`;

const englishOf = (slide: SliderSlide): Readonly<Record<SlideTextPart, string | null>> => ({
  label: slide.label,
  headline: slide.headline,
  text: slide.text,
  button: slide.buttonLabel,
  alt: slide.picture?.alt ?? null,
});

const LIMITS: Readonly<Record<SlideTextPart, number>> = {
  label: SLIDER_LIMITS.label,
  headline: SLIDER_LIMITS.headline,
  text: SLIDER_LIMITS.text,
  button: SLIDER_LIMITS.buttonLabel,
  alt: SLIDER_LIMITS.alt,
};

/**
 * Every word of a published slider as translatable texts (ICU literals), also of a slide that is
 * not shown now: it may be again without a publish (a switch, a start time).
 */
export function sliderTextsOf(sliderId: string, document: SliderDocument): PageText[] {
  const title = document.display.title;
  const heading =
    document.view === 'hero' || title === null || title.trim() === ''
      ? []
      : [{ key: sliderTitleKey(sliderId), english: icuLiteral(title) }];
  return [
    ...heading,
    ...document.slides.flatMap((slide) => {
      const english = englishOf(slide);
      return SLIDE_TEXT_PARTS.flatMap((part) => {
        const text = english[part];
        return text === null || text.trim() === ''
          ? []
          : [{ key: keyOf(sliderId, slide.id, part), english: icuLiteral(text) }];
      });
    }),
  ];
}

/** The words of one slide a buyer reads. */
export interface SlideWords {
  readonly label: string | null;
  readonly headline: string | null;
  readonly text: string | null;
  readonly buttonLabel: string | null;
  /** The description of the slide's own picture (not of one made for a language). */
  readonly alt: string | null;
}

/**
 * The slide's words in the buyer's language: each Reviewed translation that is plain and fits
 * (twice the English limit at most), else the English. `translated` null: the English.
 */
export function slideWordsIn(
  sliderId: string,
  slide: SliderSlide,
  translated: Readonly<Record<string, string>> | null,
): SlideWords {
  const english = englishOf(slide);
  const say = (part: SlideTextPart): string | null => {
    const text = english[part];
    return text === null
      ? null
      : wordsOf(translated, keyOf(sliderId, slide.id, part), text, LIMITS[part]);
  };
  return {
    label: say('label'),
    headline: say('headline'),
    text: say('text'),
    buttonLabel: say('button'),
    alt: say('alt'),
  };
}
