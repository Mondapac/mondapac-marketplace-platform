import { ApiProperty } from '@nestjs/swagger';
import { BLOCK_EVENT_TYPES, MAX_BLOCK_EVENTS, MAX_STATS_DAYS } from '../domain/block-count';
import {
  MAX_SHOWCASE_EVENTS,
  MAX_SHOWCASE_STATS_DAYS,
  MAX_SHOWCASES_PER_REQUEST,
  SHOWCASE_EVENT_TYPES,
} from '../domain/showcase-count';
import {
  MAX_SLIDER_EVENTS,
  MAX_SLIDER_STATS_DAYS,
  MAX_SLIDERS_PER_REQUEST,
  SLIDER_DEVICES,
  SLIDER_EVENT_TYPES,
} from '../domain/slider-count';
import { MAX_POPUP_STATS_DAYS, POPUP_DEVICES, POPUP_EVENT_TYPES } from '../domain/popup-count';
import { SIGN_UP_ARMS, SIGN_UP_STEPS } from '../domain/sign-up-count';
import type { PopupStatsView } from '../application/use-cases/view-popup-stats.use-case';
import type { SliderStatsView } from '../application/use-cases/view-slider-stats.use-case';
import { BEHAVIOUR_KINDS, MAX_SEARCH_QUERY_LENGTH } from '../domain/behaviour-event';
import type { BlockStatsView } from '../application/use-cases/view-block-stats.use-case';
import type { ShowcaseStatsView } from '../application/use-cases/view-showcase-stats.use-case';
import type { PersonalizationView } from '../application/use-cases/view-personalization.use-case';
import type { MyStoresPage } from '../application/use-cases/list-my-stores.use-case';
import type { FollowState } from '../application/use-cases/view-store-follow.use-case';

// Bodies of the engagement routes.

export class BehaviourEventRequest {
  @ApiProperty({
    enum: BEHAVIOUR_KINDS,
    description:
      'product-viewed (productId, offerId?), category-viewed (categoryId), ' +
      'search-performed (query) or added-to-cart (offerId, variantId). A field of another kind is refused.',
  })
  kind!: string;
  @ApiProperty({ required: false, format: 'uuid' })
  productId?: string;
  @ApiProperty({ required: false, format: 'uuid' })
  offerId?: string;
  @ApiProperty({ required: false, format: 'uuid' })
  variantId?: string;
  @ApiProperty({ required: false, format: 'uuid' })
  categoryId?: string;
  @ApiProperty({
    required: false,
    maxLength: MAX_SEARCH_QUERY_LENGTH,
    description: 'The search text as typed; kept normalized, never logged.',
  })
  query?: string;
}

export class BlockEventRequest {
  @ApiProperty({ format: 'uuid', description: 'The published page the block is on.' })
  pageId!: string;
  @ApiProperty({ format: 'uuid', description: 'The id of the module placement (the block).' })
  placementId!: string;
  @ApiProperty({ enum: BLOCK_EVENT_TYPES })
  type!: string;
}

export class BlockEventsRequest {
  @ApiProperty({
    type: [BlockEventRequest],
    minItems: 1,
    maxItems: MAX_BLOCK_EVENTS,
    description: 'Identical events of one request count once.',
  })
  events!: BlockEventRequest[];
}

export class RecordedBody {
  @ApiProperty({
    description:
      'false when nothing was kept: the browser sent Sec-GPC: 1 or the customer switched personalization off.',
  })
  recorded!: boolean;
}

export class PersonalizationRequest {
  @ApiProperty({
    description: 'true: use my shopping behaviour to personalize; false: stop and delete it.',
  })
  enabled!: boolean;
}

export class PersonalizationBody {
  @ApiProperty({ description: 'Whether shopping behaviour is recorded and used.' })
  enabled!: boolean;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the customer last changed it; null when they never did.',
  })
  changedAt!: string | null;
}

export const personalizationBody = (view: PersonalizationView): PersonalizationBody => ({
  enabled: view.enabled,
  changedAt: view.changedAt?.toString() ?? null,
});

export class BlockDayBody {
  @ApiProperty({ format: 'date', description: 'A UTC calendar day.' })
  day!: string;
  @ApiProperty()
  impressions!: number;
  @ApiProperty()
  clicks!: number;
}

export class BlockStatsBody {
  @ApiProperty({ description: 'The id of the module placement (the block).' })
  placementId!: string;
  @ApiProperty({ description: 'Times shown over the span.' })
  impressions!: number;
  @ApiProperty({ description: 'Times clicked over the span.' })
  clicks!: number;
  @ApiProperty({ type: [BlockDayBody], description: 'Only the days that have a count, in order.' })
  days!: BlockDayBody[];
}

export class PageBlockStatsBody {
  @ApiProperty({ format: 'uuid' })
  pageId!: string;
  @ApiProperty({ format: 'date' })
  from!: string;
  @ApiProperty({ format: 'date', description: `At most ${MAX_STATS_DAYS} days after from.` })
  to!: string;
  @ApiProperty({ description: 'true: the span holds more rows than one read loads.' })
  truncated!: boolean;
  @ApiProperty({
    type: [BlockStatsBody],
    description:
      'Blocks with a count, most shown first. A placement no longer on the page may appear.',
  })
  blocks!: BlockStatsBody[];
}

export const pageBlockStatsBody = (view: BlockStatsView): PageBlockStatsBody => ({
  pageId: view.pageId,
  from: view.from.toString(),
  to: view.to.toString(),
  truncated: view.truncated,
  blocks: view.blocks.map((block) => ({
    placementId: block.placementId,
    impressions: block.impressions,
    clicks: block.clicks,
    days: block.days.map((d) => ({
      day: d.day.toString(),
      impressions: d.impressions,
      clicks: d.clicks,
    })),
  })),
});

export class ShowcaseEventRequest {
  @ApiProperty({ format: 'uuid', description: 'The showcase (CMS > Showcases) that was shown.' })
  showcaseId!: string;
  @ApiProperty({
    enum: SHOWCASE_EVENT_TYPES,
    description: 'cart-add: a card of the showcase was put in the cart (no product is named).',
  })
  type!: string;
  @ApiProperty({
    required: false,
    description: 'true on an impression drawn from the showcase fallback source.',
  })
  fallback?: boolean;
}

export class ShowcaseEventsRequest {
  @ApiProperty({
    type: [ShowcaseEventRequest],
    minItems: 1,
    maxItems: MAX_SHOWCASE_EVENTS,
    description: `Identical events of one request count once; at most ${MAX_SHOWCASES_PER_REQUEST} showcases.`,
  })
  events!: ShowcaseEventRequest[];
}

export class ShowcaseDayBody extends BlockDayBody {
  @ApiProperty({ description: 'Cards put in the cart from the showcase.' })
  cartAdds!: number;
  @ApiProperty({ description: 'Of impressions, those drawn from the fallback source.' })
  fallbackImpressions!: number;
}

export class ShowcaseStatsBody {
  @ApiProperty({ format: 'uuid' })
  showcaseId!: string;
  @ApiProperty({ description: 'Times shown over the span.' })
  impressions!: number;
  @ApiProperty({ description: 'Times clicked over the span.' })
  clicks!: number;
  @ApiProperty({ description: 'Cards put in the cart from the showcase over the span.' })
  cartAdds!: number;
  @ApiProperty({ description: 'Of impressions, those drawn from the fallback source.' })
  fallbackImpressions!: number;
  @ApiProperty({
    type: [ShowcaseDayBody],
    description: 'Only the days that have a count, in order.',
  })
  days!: ShowcaseDayBody[];
}

export class ShowcaseStatsListBody {
  @ApiProperty({ format: 'date' })
  from!: string;
  @ApiProperty({
    format: 'date',
    description: `At most ${MAX_SHOWCASE_STATS_DAYS} days after from.`,
  })
  to!: string;
  @ApiProperty({ description: 'true: the span holds more rows than one read loads.' })
  truncated!: boolean;
  @ApiProperty({
    type: [ShowcaseStatsBody],
    description: 'One entry per asked showcase, in the order asked; zeros when it has no count.',
  })
  showcases!: ShowcaseStatsBody[];
}

export const showcaseStatsListBody = (view: ShowcaseStatsView): ShowcaseStatsListBody => ({
  from: view.from.toString(),
  to: view.to.toString(),
  truncated: view.truncated,
  showcases: view.showcases.map((entry) => ({
    showcaseId: entry.showcaseId,
    impressions: entry.impressions,
    clicks: entry.clicks,
    cartAdds: entry.cartAdds,
    fallbackImpressions: entry.fallbackImpressions,
    days: entry.days.map((d) => ({
      day: d.day.toString(),
      impressions: d.impressions,
      clicks: d.clicks,
      cartAdds: d.cartAdds,
      fallbackImpressions: d.fallbackImpressions,
    })),
  })),
});

export class SliderEventRequest {
  @ApiProperty({ format: 'uuid', description: 'The slider (CMS > Sliders) the slide belongs to.' })
  sliderId!: string;
  @ApiProperty({ format: 'uuid', description: 'The slide that was seen or clicked.' })
  slideId!: string;
  @ApiProperty({ enum: SLIDER_EVENT_TYPES })
  type!: string;
}

export class SliderEventsRequest {
  @ApiProperty({
    enum: SLIDER_DEVICES,
    description: 'The width class of the screen (phone: narrower than 700 px). Not a device id.',
  })
  device!: string;
  @ApiProperty({
    type: [SliderEventRequest],
    minItems: 1,
    maxItems: MAX_SLIDER_EVENTS,
    description: `Identical events of one request count once; at most ${MAX_SLIDERS_PER_REQUEST} sliders.`,
  })
  events!: SliderEventRequest[];
}

export class SliderCountsBody {
  @ApiProperty({ description: 'Times seen over the span.' })
  impressions!: number;
  @ApiProperty({ description: 'Times clicked over the span.' })
  clicks!: number;
}

export class SliderSlideStatsBody extends SliderCountsBody {
  @ApiProperty({ format: 'uuid' })
  slideId!: string;
  @ApiProperty({ type: SliderCountsBody })
  phone!: SliderCountsBody;
  @ApiProperty({ type: SliderCountsBody })
  desktop!: SliderCountsBody;
}

export class SliderStatsBody extends SliderCountsBody {
  @ApiProperty({ format: 'uuid' })
  sliderId!: string;
  @ApiProperty({ type: SliderCountsBody })
  phone!: SliderCountsBody;
  @ApiProperty({ type: SliderCountsBody })
  desktop!: SliderCountsBody;
  @ApiProperty({
    type: [SliderSlideStatsBody],
    description: 'Every slide with a count, most seen first; slides removed since are included.',
  })
  slides!: SliderSlideStatsBody[];
  @ApiProperty({ type: [BlockDayBody], description: 'Only the days that have a count, in order.' })
  days!: BlockDayBody[];
}

export class SliderStatsListBody {
  @ApiProperty({ format: 'date' })
  from!: string;
  @ApiProperty({
    format: 'date',
    description: `At most ${MAX_SLIDER_STATS_DAYS} days after from.`,
  })
  to!: string;
  @ApiProperty({ description: 'true: the span holds more rows than one read loads.' })
  truncated!: boolean;
  @ApiProperty({
    type: [SliderStatsBody],
    description: 'One entry per asked slider, in the order asked; zeros when it has no count.',
  })
  sliders!: SliderStatsBody[];
}

const countsBody = (counts: { readonly impressions: number; readonly clicks: number }) => ({
  impressions: counts.impressions,
  clicks: counts.clicks,
});

export const sliderStatsListBody = (view: SliderStatsView): SliderStatsListBody => ({
  from: view.from.toString(),
  to: view.to.toString(),
  truncated: view.truncated,
  sliders: view.sliders.map((entry) => ({
    sliderId: entry.sliderId,
    ...countsBody(entry),
    phone: countsBody(entry.phone),
    desktop: countsBody(entry.desktop),
    slides: entry.slides.map((slide) => ({
      slideId: slide.slideId,
      ...countsBody(slide),
      phone: countsBody(slide.phone),
      desktop: countsBody(slide.desktop),
    })),
    days: entry.days.map((d) => ({ day: d.day.toString(), ...countsBody(d) })),
  })),
});

export class PopupEventRequest {
  @ApiProperty({ format: 'uuid', description: 'The popup (CMS > Popups).' })
  popupId!: string;
  @ApiProperty({ minimum: 1, description: 'The version the buyer saw; only the live one counts.' })
  versionNo!: number;
  @ApiProperty({
    enum: POPUP_DEVICES,
    description: 'The width class of the screen (phone: narrower than 700 px). Not a device id.',
  })
  device!: string;
  @ApiProperty({
    enum: POPUP_EVENT_TYPES,
    description: 'shown; used: its button; closed: by the buyer, not by another panel or page.',
  })
  type!: string;
}

export class SignUpStepRequest {
  @ApiProperty({ format: 'uuid', description: 'The sign-up popup (CMS > Popups).' })
  popupId!: string;
  @ApiProperty({
    minimum: 1,
    description: 'The version the browser was given; only the live one counts.',
  })
  versionNo!: number;
  @ApiProperty({
    enum: SIGN_UP_ARMS,
    description: 'The browser’s group: A is shown the popup, B is the comparison group.',
  })
  arm!: string;
  @ApiProperty({
    enum: POPUP_DEVICES,
    description: 'The width class of the screen. Not a device id.',
  })
  device!: string;
  @ApiProperty({
    enum: SIGN_UP_STEPS,
    description:
      'reached: the page the popup opens on; shown: in group B, the moment it would have been ' +
      'shown; closed: by the buyer; code-requested, code-confirmed and account-created: in the popup.',
  })
  step!: string;
}

export class PopupCountsBody {
  @ApiProperty({ description: 'Times shown.' })
  shown!: number;
  @ApiProperty({ description: 'Times its button was used.' })
  used!: number;
  @ApiProperty({ description: 'Times the buyer closed it.' })
  closed!: number;
}

export class PopupDeviceCountsBody extends PopupCountsBody {
  @ApiProperty({ type: PopupCountsBody })
  phone!: PopupCountsBody;
  @ApiProperty({ type: PopupCountsBody })
  desktop!: PopupCountsBody;
}

export class PopupDayBody extends PopupDeviceCountsBody {
  @ApiProperty({ format: 'date', description: 'UTC day.' })
  day!: string;
}

export class PopupStatsBody extends PopupDeviceCountsBody {
  @ApiProperty({ format: 'uuid' })
  popupId!: string;
  @ApiProperty({ type: [PopupDayBody], description: 'Only the days that have a count, in order.' })
  days!: PopupDayBody[];
}

export class PopupStatsListBody {
  @ApiProperty({ format: 'date' })
  from!: string;
  @ApiProperty({
    format: 'date',
    description: `At most ${MAX_POPUP_STATS_DAYS} days, both included.`,
  })
  to!: string;
  @ApiProperty({
    type: [PopupStatsBody],
    description: 'One entry per asked popup, in the order asked; zeros when it has no count.',
  })
  popups!: PopupStatsBody[];
}

type PopupNumbers = PopupStatsView['popups'][number]['phone'];
const popupCountsBody = ({ shown, used, closed }: PopupNumbers): PopupCountsBody => ({
  shown,
  used,
  closed,
});
const popupDevicesBody = (
  counts: PopupNumbers & { readonly phone: PopupNumbers; readonly desktop: PopupNumbers },
): PopupDeviceCountsBody => ({
  ...popupCountsBody(counts),
  phone: popupCountsBody(counts.phone),
  desktop: popupCountsBody(counts.desktop),
});

export const popupStatsListBody = (view: PopupStatsView): PopupStatsListBody => ({
  from: view.from.toString(),
  to: view.to.toString(),
  popups: view.popups.map((entry) => ({
    popupId: entry.popupId,
    ...popupDevicesBody(entry),
    days: entry.days.map((d) => ({ day: d.day.toString(), ...popupDevicesBody(d) })),
  })),
});

export class StoreFollowBody {
  @ApiProperty({ format: 'uuid' })
  sellerId!: string;
  @ApiProperty()
  following!: boolean;
  @ApiProperty({ type: String, nullable: true, format: 'date-time' })
  followedAt!: string | null;
}

export const storeFollowBody = (state: FollowState): StoreFollowBody => ({
  sellerId: state.sellerId,
  following: state.following,
  followedAt: state.followedAt?.toString() ?? null,
});

export class MyStoreLogoBody {
  @ApiProperty({ description: 'Names the image in the public image route.' })
  id!: string;
  @ApiProperty({ description: 'Pixels of the `large` size.' }) width!: number;
  @ApiProperty({ description: 'Pixels of the `large` size.' }) height!: number;
}

export class MyStoreBody {
  @ApiProperty({ format: 'uuid' })
  sellerId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The store address now; null when the store is no longer public.',
  })
  slug!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The public store name now; null when the store is no longer public.',
  })
  name!: string | null;
  @ApiProperty({
    type: MyStoreLogoBody,
    nullable: true,
    description:
      'The current logo, or null when there is none or the store is no longer public. Read it at ' +
      '`GET sellers/stores/:slug/images/:id/:size` (size small or large).',
  })
  logo!: MyStoreLogoBody | null;
  @ApiProperty({ format: 'date-time' })
  followedAt!: string;
}

export class MyStoresBody {
  @ApiProperty({ type: [MyStoreBody] })
  items!: MyStoreBody[];
  @ApiProperty({ description: 'Every store the customer follows.' })
  total!: number;
  @ApiProperty({ type: String, nullable: true, description: 'Pass as `cursor` for the next page.' })
  nextCursor!: string | null;
}

export const myStoresBody = (page: MyStoresPage): MyStoresBody => ({
  items: page.items.map((item) => ({
    sellerId: item.sellerId,
    slug: item.slug,
    name: item.name,
    logo:
      item.logo === null
        ? null
        : { id: item.logo.id, width: item.logo.width, height: item.logo.height },
    followedAt: item.followedAt.toString(),
  })),
  total: page.total,
  nextCursor: page.nextCursor,
});
