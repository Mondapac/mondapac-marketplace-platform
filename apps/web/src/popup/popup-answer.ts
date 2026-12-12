import { under } from '../shell/breakpoints.ts';
import type { PictureSet } from '../storefront/picture-set.ts';
import { imageSetOf, imageSrcOf, plainText, sitePath } from '../storefront/slides.ts';

// The popup the API answers (`GET storefront/popup`), checked field by field like the slides: the
// body is untrusted and a popup that fails any check is dropped whole (never shown in part).
// Texts are plain (no markup, no URL); the button path is a site path from the API's allow-list,
// checked again here; the picture is only ever our own media origin.

export const POPUP_TRIGGERS = ['delay', 'scroll', 'second-page', 'exit-intent'] as const;
export type PopupTriggerName = (typeof POPUP_TRIGGERS)[number];

export interface PopupView {
  readonly id: string;
  readonly versionNo: number;
  readonly format: 'modal' | 'top-bar';
  readonly eyebrow?: string;
  readonly headline: string;
  readonly body?: string;
  readonly ctaLabel: string;
  readonly href: string;
  readonly dismissLabel?: string;
  readonly image?: {
    readonly src: string;
    readonly alt: string;
    readonly decorative: boolean;
    readonly set?: PictureSet;
  };
  readonly trigger: PopupTriggerName;
  readonly delaySeconds: number;
  /** Days a closed popup rests; null: never again after it is closed. */
  readonly restDays: number | null;
  readonly maxViews: number;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
/** The first path segments a button may open (the API's own allow-list, kept in step on purpose). */
const PATH_ROOTS = new Set([
  '',
  'offers',
  'express',
  'certified',
  'sellers',
  'search',
  'c',
  'p',
  's',
  'l',
]);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function optionalText(value: unknown, max: number): string | undefined | null {
  if (value === null || value === undefined) return undefined;
  const text = plainText(value, max);
  return text === undefined ? null : text;
}

/** The popup picture is at most as wide as the card: the page on a phone, a fixed card above. */
const POPUP_IMAGE_SIZES = `${under('tablet')} 100vw, 480px`;

/** The one popup of an answer body, or null when there is none or it fails a check. */
export function popupOf(body: unknown, mediaOrigin: string | null): PopupView | null {
  if (!isObject(body) || !isObject(body.popup)) return null;
  const raw = body.popup;
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) return null;
  if (typeof raw.versionNo !== 'number' || !Number.isInteger(raw.versionNo)) return null;
  if (raw.format !== 'modal' && raw.format !== 'top-bar') return null;
  const headline = plainText(raw.headline, 60);
  const ctaLabel = plainText(raw.ctaLabel, 24);
  if (headline === undefined || ctaLabel === undefined) return null;
  const eyebrow = optionalText(raw.eyebrow, 40);
  const text = optionalText(raw.body, 160);
  const dismissLabel = optionalText(raw.dismissLabel, 24);
  if (eyebrow === null || text === null || dismissLabel === null) return null;
  const href = sitePath(raw.href);
  if (href === undefined || !PATH_ROOTS.has(href.slice(1).split(/[/?]/u)[0] ?? '')) return null;
  if (!POPUP_TRIGGERS.includes(raw.trigger as PopupTriggerName)) return null;
  const delay = raw.delaySeconds;
  if (typeof delay !== 'number' || !Number.isInteger(delay) || delay < 0 || delay > 60) return null;
  const rest = raw.restDays;
  if (
    rest !== null &&
    (typeof rest !== 'number' || !Number.isInteger(rest) || rest < 1 || rest > 30)
  ) {
    return null;
  }
  const max = raw.maxViews;
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > 10) return null;
  let image: PopupView['image'];
  if (raw.image !== null && raw.image !== undefined) {
    if (!isObject(raw.image) || typeof raw.image.decorative !== 'boolean') return null;
    const src = imageSrcOf(raw.image, mediaOrigin);
    if (src === undefined) return null;
    const alt = raw.image.decorative ? '' : plainText(raw.image.alt, 160);
    if (alt === undefined) return null;
    const set = imageSetOf(raw.image, mediaOrigin, POPUP_IMAGE_SIZES);
    image = { src, alt, decorative: raw.image.decorative, ...(set === undefined ? {} : { set }) };
  }
  return {
    id: raw.id.toLowerCase(),
    versionNo: raw.versionNo,
    format: raw.format,
    ...(eyebrow === undefined ? {} : { eyebrow }),
    headline,
    ...(text === undefined ? {} : { body: text }),
    ctaLabel,
    href,
    ...(dismissLabel === undefined ? {} : { dismissLabel }),
    ...(image === undefined ? {} : { image }),
    trigger: raw.trigger as PopupTriggerName,
    delaySeconds: delay,
    restDays: rest,
    maxViews: max,
  };
}
