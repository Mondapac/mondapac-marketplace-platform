import type { Temporal } from '@mondapac/shared-kernel';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { hasNoEnd } from '../domain/popups';
import type {
  PopupListPage,
  PopupRowView,
  PopupSummaryView,
} from '../application/use-cases/list-popups.use-case';
import type {
  PopupOfferChoices,
  PopupOfferView,
} from '../application/use-cases/list-popup-offers.use-case';
import type { PopupCalendar } from '../application/use-cases/view-popup-calendar.use-case';
import type {
  PopupDetailView,
  PopupVersionView,
} from '../application/use-cases/view-popup.use-case';
import type { PopupOverlaps } from '../application/use-cases/view-popup-overlaps.use-case';
import type { PublishedPopupAnswer } from '../application/use-cases/view-published-popup.use-case';

// Bodies of the popup routes. Popup content is data (plain texts, an allow-listed site path, ids,
// a ready-made image key or a library image); the buyer app renders every text as text.

const STATUSES = ['draft', 'pending', 'scheduled', 'live', 'ended', 'paused', 'archived'];

const NO_END_DESCRIPTION =
  'The popup has no end date (a sign-up form only); `endsAt` is then far ahead and no date to show.';

export class PopupSummaryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['modal', 'top-bar'] }) format!: string;
  @ApiProperty() internalName!: string;
  @ApiProperty({
    enum: STATUSES,
    description: 'scheduled, live and ended follow from the window and the clock.',
  })
  status!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ description: NO_END_DESCRIPTION }) noEnd!: boolean;
  @ApiProperty({ description: '1 to 100; the larger number is shown first.' }) priority!: number;
  @ApiProperty() hasDraft!: boolean;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({
    type: [String],
    enum: [
      'target-not-served',
      'sign-up-off',
      'target-gone',
      'offer-missing',
      'offer-ended',
      'offer-not-running',
      'sign-up-without-offer',
      'not-seen',
      'offer-extended',
      'ends-soon',
      'no-translation',
    ],
    description:
      'Why the popup needs a person, beside its status (empty: nothing). target-not-served: its ' +
      'live version is aimed, in part or in whole, at a delivery area saved before areas ' +
      'had codes, which the buyer site cannot use. sign-up-off: a sign-up form while the Market has them turned off, so nobody sees it. offer-missing, offer-ended, offer-not-running: its offer is gone, ' +
      'over, or on hold, not started or without a special now, so it is hidden. ' +
      'sign-up-without-offer: a sign-up form shown as text without its discount, which does not run ' +
      'or is not the approved one any more. ' +
      'offer-extended: it ends with its offer, which now ends later. no-translation: a word of it ' +
      'has no Reviewed translation in a Published language, whose buyers read it in English. Only in the list ' +
      'and the calendar: target-gone (a category, product, seller store or landing page it is ' +
      'aimed at is not on the site now), not-seen (live for 7 days, not shown in the last 7) and ends-soon (under 3 days). A ' +
      'source that does not answer adds no reason.',
  })
  attention!: string[];
}

export class PopupOfferBody {
  @ApiProperty({ type: Object, description: 'The offer as `content.offer` names it.' })
  ref!: object;
  @ApiProperty({
    enum: ['found', 'missing', 'unavailable'],
    description: 'missing: it cannot be advertised; unavailable: its owner did not answer.',
  })
  status!: string;
  @ApiProperty({ enum: ['live', 'scheduled', 'waiting', 'ended', 'held', 'unknown'] })
  state!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    enum: [
      'paused',
      'pending-approval',
      'promotions-off',
      'first-order-off',
      'tax-ruling',
      'outside-hours',
      'budget-too-small',
      'budget-used-up',
      'test-mode',
    ],
  })
  heldBy!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Its name; staff only.' })
  label!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) startsAt!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) timeZone!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'What buyers read: "$10 off".' })
  offerText!: string | null;
  @ApiProperty({ nullable: true, type: String }) terms!: string | null;
}

export class PopupWhereBody {
  @ApiProperty({ enum: ['all', 'home', 'category', 'product', 'seller', 'landing'] })
  scope!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) scopeId!: string | null;
  @ApiProperty() includeSubcategories!: boolean;
  @ApiProperty({
    type: [String],
    description: 'The name of the target, a category after its ancestors; empty: none to tell.',
  })
  names!: string[];
  @ApiProperty({
    enum: ['ok', 'gone', 'unknown'],
    description: 'gone: not on the buyer site any more; unknown: its owner did not answer.',
  })
  state!: string;
}

export class PopupViewsBody {
  @ApiProperty({ description: 'Times shown. Approximate.' }) shown!: number;
  @ApiProperty({ description: 'Times the button was used. Approximate.' }) used!: number;
}

export class PopupRowBody extends PopupSummaryBody {
  @ApiProperty({
    type: [PopupWhereBody],
    nullable: true,
    description: 'The pages of the live version, or of the draft of a popup never approved.',
  })
  where!: PopupWhereBody[] | null;
  @ApiProperty({ enum: ['all', 'desktop', 'mobile'], nullable: true, type: String })
  devices!: string | null;
  @ApiProperty({ enum: ['card', 'picture', 'sign-up'], nullable: true, type: String })
  layout!: string | null;
  @ApiProperty({ type: PopupOfferBody, nullable: true, description: 'Null: no offer.' })
  offer!: PopupOfferBody | null;
  @ApiProperty({
    type: PopupViewsBody,
    nullable: true,
    description: 'The last 7 UTC days, today included. Null: the numbers could not be read.',
  })
  views!: PopupViewsBody | null;
}

export class PopupListBody {
  @ApiProperty({ type: [PopupRowBody] }) items!: PopupRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with prev-next paging.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class PopupCalendarOverlapBody {
  @ApiProperty({ type: Object, description: '{ id, internalName }: offered to a buyer first.' })
  first!: object;
  @ApiProperty({ type: Object, description: '{ id, internalName }' }) second!: object;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ description: 'Neither has an end date.' }) noEnd!: boolean;
  @ApiProperty({ type: [PopupWhereBody], description: 'The pages both are aimed at.' })
  pages!: PopupWhereBody[];
}

export class PopupCalendarBody {
  @ApiProperty({ type: [PopupRowBody], description: 'In the order they start.' })
  popups!: PopupRowBody[];
  @ApiProperty({
    type: [PopupCalendarOverlapBody],
    description: 'Popups a buyer could meet on the same page at the same time, soonest first.',
  })
  overlaps!: PopupCalendarOverlapBody[];
  @ApiProperty({ description: 'There are more overlaps than were named.' }) moreOverlaps!: boolean;
  @ApiProperty({
    description: 'False: the category tree did not answer, so an overlap may be missing.',
  })
  complete!: boolean;
}

export class PopupCountsBody {
  @ApiProperty({
    type: Object,
    description: 'all, draft, pending, scheduled, live, paused, ended, archived and attention.',
  })
  counts!: Record<string, number>;
}

export class PopupVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() versionNo!: number;
  @ApiProperty() internalName!: string;
  @ApiProperty({ enum: ['modal', 'top-bar'] }) format!: string;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      '{ layout: "card" | "picture" | "sign-up", eyebrow, headline, body, look: "text" | "picture-text" | "designed" | null, art: { desktop: { ref }, phone: { ref } | null, description | null, byLanguage: { [language]: { desktop, phone, description } } } | null, benefits: string[], ctaLabel, ctaPath, dismissLabel, image: { ref, alt, decorative, phone: { ref } | null } | null, picture: { desktop: { ref }, phone: { ref } | null, description, linkPath } | null, offer?: { kind: "first-order" } | { kind: "promotion", id } | { kind: "product-special", productId }, offerFacts: { reward: { kind: "fixed", amount } | { kind: "percent", bps }, cap | null, minSpend | null } | null, alignment: "center" | "start" }. A card has a headline, ctaLabel and ctaPath and no picture; a picture-only popup (modal only) has a picture and none of them, nor an eyebrow, body or image; a sign-up form (modal only) has a headline, maybe a body, up to 3 benefits, a look, with art unless it is text, maybe the first-order offer, and nothing else but dismissLabel. `offerFacts` is the discount that form was saved with, written by the server; buyers see the offer and the pictures only while the running discount is the same, else the text look without an offer. The art is for the default language and byLanguage (at most 8) for the others, whose buyers else see the text look; a null description says that the picture is decorative and has no words (picture-text only), and then it serves every language.',
  })
  content!: object | null;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      '{ audience, devices, areas: service area code[], pages: [{ scope, scopeId, includeSubcategories }], holdoutPercent }. A sign-up form has the audience guests and a holdoutPercent (0 to 50: the guests that do not see it, to compare with); every other popup has everyone and null.',
  })
  targeting!: object | null;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      '{ trigger, delaySeconds, pageNumber | null, restDays | null, maxViews }. A sign-up form has the trigger page-number with a pageNumber (2 to 10): it opens from that page of the visit on, delaySeconds after the page is ready.',
  })
  timing!: object | null;
  @ApiProperty() priority!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ description: NO_END_DESCRIPTION }) noEnd!: boolean;
  @ApiProperty({
    description: 'Approval sets the end from the offer; `endsAt` of a draft is the expected end.',
  })
  endsWithOffer!: boolean;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) approvedAt!: string | null;
}

export class PopupOfferChoicesBody {
  @ApiProperty({
    enum: ['on', 'off', 'unavailable'],
    description: 'off: promotions are switched off in the Market, so `platform` is empty.',
  })
  promotions!: string;
  @ApiProperty({ type: PopupOfferBody }) firstOrder!: PopupOfferBody;
  @ApiProperty({ type: [PopupOfferBody], description: 'Newest first.' })
  platform!: PopupOfferBody[];
  @ApiProperty({ description: 'More promotions match than were read: search by name.' })
  more!: boolean;
  @ApiProperty({ type: PopupOfferBody, nullable: true, description: 'The offer of `offer`.' })
  chosen!: PopupOfferBody | null;
}

export class PopupDetailBody extends PopupSummaryBody {
  @ApiProperty({ type: PopupVersionBody, nullable: true }) draft!: PopupVersionBody | null;
  @ApiProperty({ type: PopupVersionBody, nullable: true }) live!: PopupVersionBody | null;
  @ApiProperty({
    type: [String],
    description:
      'Fields of the draft with a blocked word (a warning; the draft is saved all the same).',
  })
  blockedFields!: string[];
  @ApiProperty({
    description:
      'Whether this Market may show sign-up forms (Market configuration). False: approve and resume ' +
      'refuse one (storefront.popup-target-not-served, `content.layout`: `switched-off`) and ' +
      'buyers see none.',
  })
  signUpForms!: boolean;
  @ApiProperty({
    description:
      'The first-order discount is not the one the sign-up form was saved with (its draft; without ' +
      'one its live version). An approval refuses it; a new save takes the discount of now.',
  })
  signUpOfferChanged!: boolean;
  @ApiProperty({ description: 'The draft was sent for approval.' }) pending!: boolean;
  @ApiProperty({
    type: Object,
    description: 'The offers of the draft and the live version, by offer key (PopupOfferBody).',
  })
  offers!: Record<string, PopupOfferBody>;
  @ApiProperty({
    type: Object,
    nullable: true,
    description:
      'Who sent the draft for approval: { displayName } (null when the admin cannot be named); null when it is not waiting.',
  })
  submittedBy!: { displayName: string | null } | null;
  @ApiProperty({
    description:
      'The draft waits for approval and the caller wrote or sent it, so a second admin must approve it.',
  })
  ownDraft!: boolean;
  @ApiProperty({
    type: [Object],
    description:
      'Newest first: { id, versionNo, endsAt, noEnd, createdAt, createdBy: { displayName }, approvedAt }',
  })
  versions!: object[];
}

export class PopupRequest {
  @ApiProperty({ enum: ['modal', 'top-bar'], description: 'Chosen on create; never changes.' })
  format?: string;
  @ApiProperty() internalName!: string;
  @ApiProperty({
    type: Object,
    description:
      'As in PopupVersionBody. On a draft change `content.offer` is required (null: no offer), so a save never drops the linked offer; on create it may be left out. `content.offerFacts` is never sent (`unknown-field`). The offer of a sign-up form may only be first-order. `content.layout` left out is card. The desktop picture of a picture-only popup must be a library image with `hasPopup`, its phone picture one with `hasMobile` (`shape`); a draft change names `picture.phone` and `picture.linkPath` (null: none), and one of a sign-up form its look, art (null: none; with byLanguage), benefits, holdoutPercent, pageNumber and delaySeconds. `art.desktop` must be a library image with `hasMobile` (the tall 4:5 one), `art.phone` one uploaded wide alone (`shape`). A popup never turns into a sign-up form or out of one (`fixed`).',
  })
  content!: object;
  @ApiProperty({ type: Object }) targeting!: object;
  @ApiPropertyOptional({ type: Object }) timing?: object;
  @ApiPropertyOptional({ description: '1 to 100, default 50.' }) priority?: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'At most 90 days after startsAt. Required, but for a sign-up form with noEnd.',
  })
  endsAt?: string;
  @ApiPropertyOptional({
    description: 'No end date, instead of endsAt; a sign-up form only. Default false.',
  })
  noEnd?: boolean;
  @ApiPropertyOptional({
    description:
      "End with the linked offer: approval sets the end to the offer's, at most 90 days after " +
      'startsAt. Default false; required on a draft change with an offer. Never with first-order.',
  })
  endsWithOffer?: boolean;
}

export class PopupOverlapBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() internalName!: string;
  @ApiProperty({ enum: ['live', 'scheduled'] }) status!: string;
  @ApiProperty({ enum: ['modal', 'top-bar'] }) format!: string;
  @ApiProperty() priority!: number;
  @ApiProperty({ enum: ['all', 'desktop', 'mobile'], description: 'Where both are shown.' })
  devices!: string;
  @ApiProperty({
    type: [Object],
    description: 'Where they meet: { scope, scopeId, includeSubcategories, name | null }',
  })
  pages!: object[];
  @ApiProperty({ format: 'date-time', description: 'From when both are shown, never before now.' })
  startsAt!: string;
  @ApiProperty({ format: 'date-time' }) endsAt!: string;
  @ApiProperty({ description: 'Neither has an end date.' }) noEnd!: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The priority that puts the asked popup just before this one; null: none left.',
  })
  before!: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The priority that puts the asked popup just after this one; null: none left.',
  })
  after!: number | null;
}

export class PopupOverlapsBody {
  @ApiProperty({ description: 'The version compared: the draft, else the live one.' })
  versionNo!: number;
  @ApiProperty() priority!: number;
  @ApiProperty({ type: [PopupOverlapBody], description: 'The one shown first comes first.' })
  items!: PopupOverlapBody[];
  @ApiProperty({
    description: 'False: some may be missing (categories did not answer, or too many popups).',
  })
  complete!: boolean;
}

export class PopupRestoreRequest {
  @ApiProperty({ description: 'The number of the version to copy into the draft.' })
  versionNo!: number;
}

export class PopupApproveRequest {
  @ApiProperty({ description: 'The version number of the draft the admin reviewed.' })
  versionNo!: number;
}

/** An end as the routes write it. */
const endOf = (endsAt: Temporal.Instant): { endsAt: string; noEnd: boolean } => ({
  endsAt: endsAt.toString(),
  noEnd: hasNoEnd(endsAt),
});

const iso = (value: { toString(): string } | null): string | null =>
  value === null ? null : value.toString();

export function popupVersionBody(version: PopupVersionView): PopupVersionBody {
  return {
    id: version.id,
    versionNo: version.versionNo,
    internalName: version.internalName,
    format: version.format,
    content: version.content,
    targeting: version.targeting,
    timing: version.timing,
    priority: version.priority,
    startsAt: version.startsAt.toString(),
    ...endOf(version.endsAt),
    endsWithOffer: version.endsWithOffer,
    createdAt: version.createdAt.toString(),
    approvedAt: iso(version.approvedAt),
  };
}

export function popupSummaryBody(view: PopupSummaryView): PopupSummaryBody {
  return {
    id: view.id,
    format: view.format,
    internalName: view.internalName,
    status: view.status,
    startsAt: view.startsAt.toString(),
    ...endOf(view.endsAt),
    priority: view.priority,
    hasDraft: view.hasDraft,
    updatedAt: view.updatedAt.toString(),
    attention: [...view.attention],
  };
}

const whereBody = (page: NonNullable<PopupRowView['where']>[number]): PopupWhereBody => ({
  ...page,
  names: [...page.names],
});

export function popupRowBody(view: PopupRowView): PopupRowBody {
  return {
    ...popupSummaryBody(view),
    where: view.where === null ? null : view.where.map(whereBody),
    devices: view.devices,
    layout: view.layout,
    offer: view.offer === null ? null : popupOfferBody(view.offer),
    views: view.views === null ? null : { shown: view.views.shown, used: view.views.used },
  };
}

export function popupCalendarBody(calendar: PopupCalendar): PopupCalendarBody {
  return {
    popups: calendar.popups.map(popupRowBody),
    overlaps: calendar.overlaps.map((overlap) => ({
      first: overlap.first,
      second: overlap.second,
      startsAt: overlap.startsAt.toString(),
      ...endOf(overlap.endsAt),
      pages: overlap.pages.map(whereBody),
    })),
    moreOverlaps: calendar.moreOverlaps,
    complete: calendar.complete,
  };
}

export function popupListBody(page: PopupListPage): PopupListBody {
  return {
    items: page.items.map(popupRowBody),
    total: page.total,
    page: page.page,
    pageSize: page.pageSize,
    paging: page.paging,
    hasNext: page.hasNext,
  };
}

export function popupOfferBody(view: PopupOfferView): PopupOfferBody {
  return { ...view, startsAt: iso(view.startsAt), endsAt: iso(view.endsAt) };
}

export function popupOfferChoicesBody(view: PopupOfferChoices): PopupOfferChoicesBody {
  return {
    promotions: view.promotions,
    firstOrder: popupOfferBody(view.firstOrder),
    platform: view.platform.map(popupOfferBody),
    more: view.more,
    chosen: view.chosen === null ? null : popupOfferBody(view.chosen),
  };
}

export function popupOverlapsBody(view: PopupOverlaps): PopupOverlapsBody {
  return {
    versionNo: view.versionNo,
    priority: view.priority,
    items: view.items.map((item) => ({
      ...item,
      pages: item.pages.map((page) => ({ ...page })),
      startsAt: item.startsAt.toString(),
      ...endOf(item.endsAt),
    })),
    complete: view.complete,
  };
}

export function popupDetailBody(view: PopupDetailView): PopupDetailBody {
  return {
    ...popupSummaryBody(view),
    draft: view.draft === null ? null : popupVersionBody(view.draft),
    live: view.live === null ? null : popupVersionBody(view.live),
    blockedFields: [...view.blockedFields],
    signUpForms: view.signUpForms,
    signUpOfferChanged: view.signUpOfferChanged,
    pending: view.pending,
    offers: Object.fromEntries(
      Object.entries(view.offers).map(([key, offer]) => [key, popupOfferBody(offer)]),
    ),
    submittedBy: view.submittedBy === null ? null : { displayName: view.submittedBy.displayName },
    ownDraft: view.ownDraft,
    versions: view.versions.map((v) => ({
      id: v.id,
      versionNo: v.versionNo,
      ...endOf(v.endsAt),
      createdAt: v.createdAt.toString(),
      createdBy: { displayName: v.createdBy.displayName },
      approvedAt: iso(v.approvedAt),
    })),
  };
}

// ---- the public read ----------------------------------------------------------------------

export class PublishedPictureBody {
  @ApiProperty({
    description: 'A key of the ready-made image set, or the id of a library picture; never a URL.',
  })
  key!: string;
  @ApiPropertyOptional() desktopUrl?: string;
  @ApiPropertyOptional() desktopSmallUrl?: string;
  @ApiPropertyOptional() mobileUrl?: string;
  @ApiPropertyOptional() mobileSmallUrl?: string;
}

export class PublishedPopupImageBody extends PublishedPictureBody {
  @ApiProperty({ description: 'Empty only when the image is decorative.' }) alt!: string;
  @ApiProperty() decorative!: boolean;
  @ApiPropertyOptional({
    type: PublishedPictureBody,
    description: 'The picture phones show instead; absent: the main one.',
  })
  phone?: PublishedPictureBody;
}

export class PublishedPopupPhonePictureBody {
  @ApiProperty({ description: 'The id of a library picture.' }) key!: string;
  @ApiProperty() mobileUrl!: string;
  @ApiProperty() mobileSmallUrl!: string;
}

export class PublishedPopupPictureBody {
  @ApiProperty({ description: 'The id of a library picture.' }) key!: string;
  @ApiProperty({ description: 'The whole picture, at most 1200 pixels a side.' }) popupUrl!: string;
  @ApiProperty({ description: 'The same, at most 600 pixels a side.' }) popupSmallUrl!: string;
  @ApiProperty({ description: 'Pixels of `popupUrl`.' }) width!: number;
  @ApiProperty() height!: number;
  @ApiPropertyOptional({
    type: PublishedPopupPhonePictureBody,
    description: 'The tall picture phones show instead; absent: the same one.',
  })
  phone?: PublishedPopupPhonePictureBody;
  @ApiProperty({ description: 'The words on the picture: the name of the dialog and its alt.' })
  description!: string;
}

export class PublishedArtPictureBody {
  @ApiProperty({ description: 'The id of a library picture.' }) key!: string;
  @ApiProperty() url!: string;
  @ApiProperty({ description: 'The same at half the size.' }) smallUrl!: string;
}

export class PublishedSignUpArtBody {
  @ApiProperty({ type: PublishedArtPictureBody, description: 'Tall (4:5), beside the form.' })
  desktop!: PublishedArtPictureBody;
  @ApiPropertyOptional({
    type: PublishedArtPictureBody,
    description: 'Wide (8:3), above the form on phones; absent: phones show the text look.',
  })
  phone?: PublishedArtPictureBody;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The words and message of the picture, its alt; null: decorative.',
  })
  description!: string | null;
}

export class PublishedSignUpBody {
  @ApiProperty({
    enum: ['text', 'picture-text', 'designed'],
    description: 'text also where the language asked for has no picture.',
  })
  look!: string;
  @ApiPropertyOptional({
    type: PublishedSignUpArtBody,
    description: 'The pictures in the language asked for; absent with the text look.',
  })
  art?: PublishedSignUpArtBody;
  @ApiProperty({ type: [String], description: 'Up to 3 lines.' }) benefits!: readonly string[];
  @ApiProperty({ description: 'From which page of the visit on it may open, 2 to 10.' })
  pageNumber!: number;
  @ApiProperty({
    description: 'The per cent of guests whose browser does not show it, 0 to 50, to compare with.',
  })
  holdoutPercent!: number;
}

export class PublishedPopupBody {
  @ApiProperty({
    format: 'uuid',
    description: 'The key of the buyer browser memory: mp-popup:<id>.',
  })
  id!: string;
  @ApiProperty() versionNo!: number;
  @ApiProperty({ enum: ['modal', 'top-bar'] }) format!: string;
  @ApiProperty({
    enum: ['card', 'picture', 'sign-up'],
    description:
      'picture: one picture is the whole popup, and its link when `href` is set. sign-up: the ' +
      "site's own form that makes an account, for guests only (see `signUp`).",
  })
  layout!: string;
  @ApiProperty({ nullable: true, type: String }) eyebrow!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null only for a picture.' })
  headline!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Null for a picture or a sign-up form.',
  })
  ctaLabel!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'A site path, never a URL; null: a sign-up form, or a picture that is no link.',
  })
  href!: string | null;
  @ApiProperty({ nullable: true, type: String }) dismissLabel!: string | null;
  @ApiProperty({
    enum: ['center', 'start'],
    description: 'Where the text of a top bar stands; always center for a modal.',
  })
  alignment!: string;
  @ApiProperty({ nullable: true, type: PublishedPopupImageBody })
  image!: PublishedPopupImageBody | null;
  @ApiProperty({ nullable: true, type: PublishedPopupPictureBody })
  picture!: PublishedPopupPictureBody | null;
  @ApiPropertyOptional({ type: PublishedSignUpBody, description: 'Only of a sign-up form.' })
  signUp?: PublishedSignUpBody;
  @ApiProperty({ enum: ['delay', 'scroll', 'second-page', 'exit-intent', 'page-number'] })
  trigger!: string;
  @ApiProperty({
    description: 'Seconds after the page is ready; 0 unless the trigger is delay or page-number.',
  })
  delaySeconds!: number;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Days of rest after a close; null: never again.',
  })
  restDays!: number | null;
  @ApiProperty({ description: 'Most times one browser is shown this popup.' }) maxViews!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The big number of the linked offer ("$10 off"), written from the offer; null: no offer.',
  })
  offerText!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The terms line, written from the offer and never edited; null: no offer.',
  })
  terms!: string | null;
  @ApiProperty({
    nullable: true,
    type: Object,
    description:
      'The facts behind offerText and terms (both always English), for a site that words them in ' +
      "another language: the offer line of a slide (kind reward or price) with productName (a price's " +
      'product), endsAt and timeZone; null: no offer.',
  })
  offer!: object | null;
}

export class PublishedPopupAnswerBody {
  @ApiProperty({
    type: [PublishedPopupBody],
    description:
      'Up to 3 popups, best first, and in its own place among them at most one sign-up form more. The browser shows the first one its own memory allows ' +
      '(not closed, used or shown too often, and not inside the rest after any close).',
  })
  popups!: PublishedPopupBody[];
  @ApiProperty({
    type: PublishedPopupBody,
    nullable: true,
    description:
      'The first of `popups` that is no sign-up form, or null; kept for a buyer site that predates the list.',
  })
  popup!: PublishedPopupBody | null;
  @ApiProperty({
    description:
      'True when the request named no `area` and a popup aimed at delivery areas would otherwise ' +
      'meet it: ask again with the area of the place the buyer chose, when it is known.',
  })
  byArea!: boolean;
  @ApiProperty({ description: 'Days without any popup after a close, 0 to 30 (Market setting).' })
  globalRestDays!: number;
  @ApiProperty({ description: 'Popups wait while the cart has items (Market setting).' })
  holdWithCart!: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) nextChangeAt!: string | null;
}

export const publishedPopupBody = (answer: PublishedPopupAnswer): PublishedPopupAnswerBody => ({
  popups: answer.popups.map((popup) => ({ ...popup })),
  popup: answer.popup === null ? null : { ...answer.popup },
  byArea: answer.byArea,
  globalRestDays: answer.globalRestDays,
  holdWithCart: answer.holdWithCart,
  nextChangeAt: answer.nextChangeAt === null ? null : answer.nextChangeAt.toString(),
});
