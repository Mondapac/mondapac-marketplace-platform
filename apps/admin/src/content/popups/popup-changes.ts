import { waits } from './popup-form.ts';
import {
  MAX_WINDOW_DAYS,
  popupOfferKey,
  type PopupContent,
  type PopupDetail,
  type PopupDevices,
  type PopupOfferRef,
  type PopupPage,
  type PopupTiming,
  type PopupVersion,
  type SignUpArt,
  type SignUpLook,
  type SignUpPictures,
} from './popup-types.ts';

// What a draft changes against the approved version (popup upgrade PR 3.5): pure data in, one row
// per changed field out, by the parts of the editor. Two values are compared by what is stored, not
// by the words shown for them, so a name that is still loading never makes or hides a change.

export const CHANGE_SECTIONS = ['content', 'offer', 'where', 'timing', 'order'] as const;
export type ChangeSection = (typeof CHANGE_SECTIONS)[number];

/** Each field a review compares, with the part of the editor it belongs to, in reading order. */
export const CHANGE_FIELDS = {
  internalName: 'content',
  eyebrow: 'content',
  headline: 'content',
  body: 'content',
  benefits: 'content',
  ctaLabel: 'content',
  ctaPath: 'content',
  dismissLabel: 'content',
  look: 'content',
  artPictures: 'content',
  artDescriptions: 'content',
  image: 'content',
  alt: 'content',
  phoneImage: 'content',
  picture: 'content',
  picturePhone: 'content',
  description: 'content',
  link: 'content',
  alignment: 'content',
  offer: 'offer',
  holdout: 'where',
  devices: 'where',
  areas: 'where',
  pages: 'where',
  trigger: 'timing',
  frequency: 'timing',
  startsAt: 'timing',
  endsAt: 'timing',
  priority: 'order',
} as const satisfies Record<string, ChangeSection>;
export type ChangeField = keyof typeof CHANGE_FIELDS;

/** How the values that are not plain text are said. */
export interface ChangeWords {
  readonly image: (ref: string) => string;
  /** The description of a picture that screen readers skip. */
  readonly decorative: string;
  readonly look: (look: SignUpLook) => string;
  /** One language's pictures of a sign-up form, or their description; null: the default language. */
  readonly artPictures: (language: string | null, pictures: SignUpPictures) => string;
  readonly artDescription: (language: string | null, description: string | null) => string;
  readonly alignment: (alignment: NonNullable<PopupContent['alignment']>) => string;
  readonly offer: (ref: PopupOfferRef) => string;
  readonly holdout: (percent: number) => string;
  readonly devices: (devices: PopupDevices) => string;
  readonly area: (id: string) => string;
  readonly everyArea: string;
  readonly page: (page: PopupPage) => string;
  readonly trigger: (timing: PopupTiming) => string;
  readonly frequency: (timing: PopupTiming) => string;
  readonly instant: (value: string) => string;
  /** Said for the end of a popup without one. */
  readonly noEnd: string;
  /** Said under an end that follows the linked offer. */
  readonly withOffer: string;
}

/** The lines of one value; empty when the field is empty. */
export type ChangeValue = readonly string[];
export interface Change {
  readonly field: ChangeField;
  /** Null when the approved version has no readable value, or there is no approved version. */
  readonly before: ChangeValue | null;
  readonly after: ChangeValue;
}
export interface PopupChanges {
  readonly changes: readonly Change[];
  /** The parts with no change, in the editor's order. */
  readonly unchanged: readonly ChangeSection[];
  /** A stored part of either version can no longer be read, so it is not compared fully. */
  readonly unreadable: boolean;
}

/** What is stored, for comparing, and how it is said. */
interface Fact {
  readonly key: string;
  readonly value: ChangeValue;
}

/** The pictures of a sign-up form by language, the default one (null) first. */
export const artLanguages = (
  art: SignUpArt,
): readonly (readonly [language: string | null, pictures: SignUpPictures])[] => [
  [null, art],
  ...Object.entries(art.byLanguage).sort(([a], [b]) => a.localeCompare(b)),
];

const pageKey = (page: PopupPage): string =>
  `${page.scope}|${page.scopeId ?? ''}|${page.includeSubcategories ? 'sub' : ''}`;

function factsOf(version: PopupVersion, words: ChangeWords): Partial<Record<ChangeField, Fact>> {
  const text = (value: string | null | undefined): Fact => ({
    key: value ?? '',
    value: value === null || value === undefined || value === '' ? [] : [value],
  });
  const said = (key: string, value: string): Fact => ({ key, value: [value] });
  const { content, targeting, timing } = version;
  const facts: Partial<Record<ChangeField, Fact>> = {
    internalName: text(version.internalName),
    startsAt: said(String(Date.parse(version.startsAt)), words.instant(version.startsAt)),
    endsAt: {
      key: `${Date.parse(version.endsAt)}|${version.endsWithOffer ? 'offer' : ''}`,
      value: [
        version.noEnd === true ? words.noEnd : words.instant(version.endsAt),
        ...(version.endsWithOffer ? [words.withOffer] : []),
      ],
    },
    priority: text(String(version.priority)),
  };
  if (content !== null) {
    const { image } = content;
    const offer = content.offer ?? null;
    facts.eyebrow = text(content.eyebrow);
    facts.headline = text(content.headline);
    facts.body = text(content.body);
    const benefits = content.benefits ?? [];
    facts.benefits = { key: JSON.stringify(benefits), value: benefits };
    facts.ctaLabel = text(content.ctaLabel);
    facts.ctaPath = text(content.ctaPath);
    facts.dismissLabel = text(content.dismissLabel);
    if (content.layout === 'sign-up') {
      const look = content.look ?? 'text';
      facts.look = said(look, words.look(look));
      const art = content.art == null ? [] : artLanguages(content.art);
      facts.artPictures = {
        key: art
          .map(([code, { desktop, phone }]) => [code, desktop.ref, phone?.ref].join())
          .join('|'),
        value: art.map(([code, pictures]) => words.artPictures(code, pictures)),
      };
      facts.artDescriptions = {
        key:
          art.length === 0
            ? ''
            : JSON.stringify(art.map(([code, each]) => [code, each.description])),
        value: art.map(([code, { description }]) => words.artDescription(code, description)),
      };
    }
    facts.image = image === null ? text(null) : said(image.ref, words.image(image.ref));
    facts.alt =
      image === null
        ? text(null)
        : image.decorative
          ? said('decorative', words.decorative)
          : { key: `alt:${image.alt}`, value: text(image.alt).value };
    const phone = image?.phone ?? null;
    facts.phoneImage = phone === null ? text(null) : said(phone.ref, words.image(phone.ref));
    const picture = content.picture ?? null;
    const phonePicture = picture?.phone ?? null;
    facts.picture =
      picture === null ? text(null) : said(picture.desktop.ref, words.image(picture.desktop.ref));
    facts.picturePhone =
      phonePicture === null ? text(null) : said(phonePicture.ref, words.image(phonePicture.ref));
    facts.description = text(picture?.description);
    facts.link = text(picture?.linkPath);
    facts.offer = offer === null ? text(null) : said(popupOfferKey(offer), words.offer(offer));
    // Only a top bar has one; a window is always centred.
    if (version.format === 'top-bar') {
      const alignment = content.alignment ?? 'center';
      facts.alignment = said(alignment, words.alignment(alignment));
    }
  }
  if (targeting !== null) {
    const areas = [...targeting.areas].sort();
    const holdout = targeting.holdoutPercent ?? null;
    if (holdout !== null) facts.holdout = said(String(holdout), words.holdout(holdout));
    facts.devices = said(targeting.devices, words.devices(targeting.devices));
    facts.areas = {
      key: areas.join(),
      value: areas.length === 0 ? [words.everyArea] : areas.map(words.area),
    };
    facts.pages = {
      key: targeting.pages.map(pageKey).sort().join(),
      value: targeting.pages.map(words.page),
    };
  }
  if (timing !== null) {
    // The seconds are kept for every trigger and count for the ones that wait.
    const seconds = waits(timing.trigger) ? timing.delaySeconds : '';
    facts.trigger = said(
      `${timing.trigger}|${seconds}|${timing.pageNumber ?? ''}`,
      words.trigger(timing),
    );
    facts.frequency = said(`${timing.maxViews}|${timing.restDays}`, words.frequency(timing));
  }
  return facts;
}

const readable = (version: PopupVersion): boolean =>
  version.content !== null && version.targeting !== null && version.timing !== null;

/**
 * The draft as an approval now would make it live: when it ends with its offer, with the offer's
 * end, at most 90 days after the start (the API's `offerEndAt`). The saved end while the offer
 * cannot be read or is gone: approval then refuses it.
 */
export function draftToApprove(popup: PopupDetail): PopupVersion | null {
  const { draft } = popup;
  const ref = draft?.content?.offer ?? null;
  const offer = ref === null ? undefined : popup.offers[popupOfferKey(ref)];
  if (draft === null || !draft.endsWithOffer || offer?.status !== 'found') return draft;
  const latest = Date.parse(draft.startsAt) + MAX_WINDOW_DAYS * 86_400_000;
  const end = offer.endsAt === null ? latest : Math.min(Date.parse(offer.endsAt), latest);
  return { ...draft, endsAt: new Date(end).toISOString() };
}

/** The fields `draft` changes; for a first version (no `live`), every field that holds something. */
export function popupChanges(
  live: PopupVersion | null,
  draft: PopupVersion,
  words: ChangeWords,
): PopupChanges {
  const was = live === null ? {} : factsOf(live, words);
  const now = factsOf(draft, words);
  const changes: Change[] = [];
  for (const field of Object.keys(CHANGE_FIELDS) as ChangeField[]) {
    const after = now[field];
    if (after === undefined) continue;
    const before = was[field];
    if (live === null ? after.value.length === 0 : before?.key === after.key) continue;
    changes.push({ field, before: before?.value ?? null, after: after.value });
  }
  const changed = new Set(changes.map(({ field }) => CHANGE_FIELDS[field]));
  return {
    changes,
    unchanged: live === null ? [] : CHANGE_SECTIONS.filter((section) => !changed.has(section)),
    unreadable: !readable(draft) || (live !== null && !readable(live)),
  };
}
