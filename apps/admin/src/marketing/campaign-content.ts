// The site content of a campaign (marketing plan PR 4.2): landing pages, popups, slides and
// showcases. Each is edited, approved and dated on its own page; a campaign only holds it.

import type { CampaignDetail } from './types.ts';

export const CONTENT_KINDS = ['PAGE', 'POPUP', 'SLIDE', 'SHOWCASE'] as const;
export type ContentKind = (typeof CONTENT_KINDS)[number];
/** The most pieces of one campaign (the API's cap). */
export const MAX_CONTENT = 50;

/** Every slide of the working copies of the Market's sliders. */
export const SLIDE_CHOICES_PATH = 'storefront/admin/sliders/slide-choices';

/** The key that reads each kind, and so shows and chooses it here. */
export const CONTENT_KEYS: Readonly<Record<ContentKind, string>> = {
  PAGE: 'storefront.page.read',
  POPUP: 'storefront.popup.read',
  SLIDE: 'storefront.slide.read',
  SHOWCASE: 'storefront.showcase.read',
};
export type ReadableContent = Readonly<Record<ContentKind, boolean>>;
export const readableContent = (keys: readonly string[]): ReadableContent => ({
  PAGE: keys.includes(CONTENT_KEYS.PAGE),
  POPUP: keys.includes(CONTENT_KEYS.POPUP),
  SLIDE: keys.includes(CONTENT_KEYS.SLIDE),
  SHOWCASE: keys.includes(CONTENT_KEYS.SHOWCASE),
});

/** For a SLIDE `id` is its slider and `slideId` the slide; null for the other kinds. */
export interface ContentRef {
  readonly kind: ContentKind;
  readonly id: string;
  readonly slideId: string | null;
}
export type ContentIssue =
  | 'missing'
  | 'not-published'
  | 'waiting-approval'
  | 'paused'
  | 'ended'
  | 'archived'
  | 'outside-dates'
  | 'not-on-page'
  | 'outside-zones';

export interface CampaignContentItem extends ContentRef {
  /** Why it is not shown, when it is not. */
  readonly state: 'read' | 'denied' | 'unavailable';
  /** Null: not read, or it does not exist any more. */
  readonly content: {
    /** Of the page, popup or showcase, or of the slider. */
    readonly name: string;
    /** A page's address or a slide's words. */
    readonly detail: string | null;
    readonly status: string;
    readonly startsAt: string | null;
    readonly endsAt: string | null;
    /** The delivery areas of a popup, empty for all; null for the other kinds. */
    readonly areas: readonly string[] | null;
  } | null;
  /** Empty: ready. */
  readonly issues: readonly ContentIssue[];
  /** Buyers do not see it now: planned campaigns decide when it shows, and none of them runs. */
  readonly hidden: boolean;
}
export interface CampaignContent {
  readonly notReady: number;
  /** Popups, slides and showcases show only while a planned campaign that holds them runs. */
  readonly byCampaignDates: boolean;
  readonly items: readonly CampaignContentItem[];
}

/** A row of {@link SLIDE_CHOICES_PATH}. */
export interface SlideChoice {
  readonly sliderId: string;
  readonly sliderName: string;
  readonly slideId: string;
  /** Its place in the slider, from 1. */
  readonly position: number;
  readonly words: string | null;
}

/** The id a picker knows a piece by: a slide by its slider and itself. */
export const pickIdOf = ({ id, slideId }: Pick<ContentRef, 'id' | 'slideId'>): string =>
  slideId === null ? id : `${id}:${slideId}`;
export function refOfPick(kind: ContentKind, pick: string): ContentRef {
  const [id = '', slideId = null] = pick.split(':');
  return { kind, id, slideId };
}

const EDITOR: Readonly<Record<ContentKind, string>> = {
  PAGE: '/content/pages',
  POPUP: '/content/popups',
  SLIDE: '/content/sliders',
  SHOWCASE: '/content/showcases',
};
/** The page where the piece is edited; for a slide, its slider. */
export const contentHref = ({ kind, id }: Pick<ContentRef, 'kind' | 'id'>): string =>
  `${EDITOR[kind]}/${encodeURIComponent(id)}`;

/** Everything in the campaign that is not ready, promotions and site content together. */
export const notReadyOf = ({ offers, content }: Pick<CampaignDetail, 'offers' | 'content'>) =>
  (offers.notReady ?? 0) + content.notReady;
