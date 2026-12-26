import type { useTranslations } from 'next-intl';
import { listText } from '../../shared/intl.ts';
import { isReadyPicture, readyPictureUrl } from './ready-pictures.ts';
import type { CampaignsValue } from '../campaign-dates/content-campaigns.ts';
import type { SliderCode } from './slider-document.ts';
import type { Slide, SliderLimits, SlideOfferView, SlideWhen } from './slider-types.ts';
import type { SlideFacts } from './use-slide-facts.ts';

export type SliderTranslate = ReturnType<typeof useTranslations<'content.sliders'>>;

/** What every part of the editor needs beside the piece of the document it edits. */
export interface SliderTools {
  readonly facts: SlideFacts;
  readonly limits: SliderLimits;
  readonly disabled: boolean;
  readonly csrfToken: string;
  /** The IANA zone dates are shown and typed in. */
  readonly zone: string;
  /** The Market's IANA zone: the clock of a weekly slide's hours (PR 3.1). */
  readonly marketZone: string;
  readonly canPickStores: boolean;
  readonly canPickBrands: boolean;
  /** Platform offers are picked from the Promotions list (`promotions.promotion.view`). */
  readonly canPickPromotions: boolean;
  /** The marketing campaigns that decide when a slide shows, by its id. */
  readonly campaignsOf: (slideId: string) => CampaignsValue;
  /** The signed-in admin may open the page of a marketing campaign. */
  readonly canOpenCampaigns: boolean;
  /** What the owners of the followed offers say now, by offer key (PR 1.5). */
  readonly offers: Readonly<Record<string, SlideOfferView>>;
  /** Where a picture is shown from: a ready-made one, just uploaded, or the panel's relay. */
  readonly pictureUrl: (ref: string) => string;
  /** The tall size of a library picture, for a phone picture (PR 2.2). */
  readonly phonePictureUrl: (ref: string) => string;
  readonly remember: (ref: string, preview: string) => void;
  /** An upload began (1) or ended (-1): nothing is saved or published meanwhile. */
  readonly uploading: (by: 1 | -1) => void;
}

export const pictureUrlOf = (
  ref: string,
  uploaded: ReadonlyMap<string, string>,
  marketId: string,
  size: 'desktop-small' | 'mobile-small' | 'popup-small' | 'popup' = 'desktop-small',
): string =>
  isReadyPicture(ref)
    ? readyPictureUrl(ref)
    : (uploaded.get(ref) ??
      `/api/storefront/slide-images/${encodeURIComponent(marketId)}/${encodeURIComponent(ref)}/${size}`);

export const errorText = (
  t: SliderTranslate,
  code: SliderCode | undefined,
  max = 0,
): string | undefined =>
  code === undefined
    ? undefined
    : code === 'too-long' && max > 0
      ? t('error.too-long', { max })
      : t(`error.${code === 'too-long' ? 'too-long-short' : code}`);

/** A slide as the admin knows it: its words, or the description of its picture. */
export function slideName(slide: Slide, index: number, t: SliderTranslate): string {
  const words =
    slide.style === 'picture-only'
      ? [slide.picture?.alt, slide.headline]
      : [slide.headline, slide.label];
  return (
    words.find((text) => (text?.trim() ?? '') !== '')?.trim() ??
    t('slide.unnamed', { n: index + 1 })
  );
}

export const whenText = (
  when: SlideWhen,
  t: SliderTranslate,
  write: (instant: string) => string,
  locale: string,
): string => {
  if (when.kind === 'always') return t('when.always');
  if (when.kind === 'offer') return t(`when.follows.${when.offer.kind}`);
  if (when.kind === 'weekly') {
    return t('when.weekly-text', {
      days: listText(
        when.days.map((day) => t(`weekdays.${day}`)),
        locale,
      ),
      from: when.from,
      to: when.to,
    });
  }
  const { startsAt, endsAt } = when;
  if (startsAt !== null && endsAt !== null) {
    return t('when.between', { from: write(startsAt), to: write(endsAt) });
  }
  if (startsAt !== null) return t('when.from', { from: write(startsAt) });
  return endsAt === null ? t('when.no-dates') : t('when.until', { to: write(endsAt) });
};
