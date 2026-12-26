import { useLocale, useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { shortDateInZone } from '../../shared/format.ts';
import { partsText } from '../../shared/intl.ts';
import {
  POPUP_ATTENTION,
  isServed,
  type PopupOfferView,
  type PopupRow,
  type PopupWhere,
} from './popup-types.ts';

// The words of a popups list row beside its status (popup upgrade PR 3.6), shared by the list and
// the calendar: where it is shown, its offer, why it needs a person. What the server could not
// find out is "Unknown", never "ended" or "0".

/** The pages one cell names before it only counts them. */
const PAGES_SHOWN = 3;

/** Whether a part of what the server checks for this popup could not be read. */
export const hasUnknown = (row: PopupRow): boolean =>
  isServed(row.status) &&
  (row.where === null ||
    row.where.some((page) => page.state === 'unknown') ||
    row.offer?.state === 'unknown' ||
    row.views === null);

export interface PopupRowTexts {
  readonly page: (page: PopupWhere) => string;
  /** "Home · All categories", at most three pages and a count of the others. */
  readonly pages: (pages: readonly PopupWhere[]) => string;
  readonly offer: (offer: PopupOfferView) => string;
  /** One line per reason, with its date when it has one. */
  readonly attention: (
    row: PopupRow,
  ) => readonly { readonly reason: string; readonly text: string }[];
}

export function usePopupRowTexts(zone: string): PopupRowTexts {
  const t = useTranslations('content.popups');
  const locale = useLocale();
  return useMemo(() => {
    const day = (instant: string) => shortDateInZone(instant, locale, zone);
    // An end is the first moment after: one at midnight belongs to the day before.
    const lastDay = (instant: string) => day(new Date(Date.parse(instant) - 1).toISOString());
    const page = (one: PopupWhere): string => {
      if (one.scopeId === null) return t(`where.every.${one.scope}`);
      if (one.state !== 'ok') return t(`where.${one.state}.${one.scope}`);
      const name = partsText(one.names, locale, ' › ');
      if (one.scope === 'seller' || one.scope === 'landing') {
        return t(`where.named.${one.scope}`, { name });
      }
      return one.includeSubcategories ? t('where.with-subcategories', { name }) : name;
    };
    const offer = (one: PopupOfferView): string => {
      if (one.status === 'unavailable') return t('unknown');
      if (one.status === 'missing') return t('offer-cell.missing');
      const name = one.ref.kind === 'first-order' ? t('offer-cell.first-order') : one.label;
      if (one.offerText === null) return name ?? t('unknown');
      return name === null ? one.offerText : partsText([one.offerText, name], locale);
    };
    const reasonText = (reason: string, row: PopupRow): string => {
      const known = POPUP_ATTENTION.find((each) => each === reason);
      switch (known) {
        case undefined:
          return t('attention.unknown');
        case 'offer-ended': {
          const end = row.offer?.endsAt ?? null;
          return end !== null && Date.parse(end) <= Date.now()
            ? t('attention.offer-ended-on', { date: lastDay(end) })
            : t('attention.offer-ended');
        }
        case 'offer-not-running': {
          const start = row.offer?.startsAt ?? null;
          if (row.offer?.state === 'scheduled' && start !== null) {
            return t('attention.offer-starts-on', { date: day(start) });
          }
          return t(
            row.offer?.state === 'waiting' ? 'attention.offer-waiting' : 'attention.offer-held',
          );
        }
        case 'ends-soon':
          return t('attention.ends-soon', { date: lastDay(row.endsAt) });
        default:
          return t(`attention.${known}`);
      }
    };
    return {
      page,
      pages: (all) => {
        const shown = all.slice(0, PAGES_SHOWN).map(page);
        const more = all.length - shown.length;
        return partsText(
          [...shown, ...(more > 0 ? [t('where.more', { count: more })] : [])],
          locale,
        );
      },
      offer,
      attention: (row) =>
        row.attention.map((reason) => ({ reason, text: reasonText(reason, row) })),
    };
  }, [t, locale, zone]);
}
