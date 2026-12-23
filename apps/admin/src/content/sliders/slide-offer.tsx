'use client';

import { SegmentedControl, Select, SwitchRow } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { formatMoney } from '../../pricing/format.ts';
import { shortInstantInZone } from '../../shared/format.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import type { SliderErrors } from './slider-document.ts';
import type { SliderTools, SliderTranslate } from './slider-tools.ts';
import {
  slideOfferKey,
  type SlideOfferRef,
  type SlideOfferView,
  type SlideTarget,
  type SlideWhen,
} from './slider-types.ts';

const OFFER_KINDS = ['product-special', 'promotion', 'first-order'] as const;
type OfferKind = (typeof OFFER_KINDS)[number];

/** The platform offers a slide may follow: the kinds a buyer can be told in one line. */
export const PLATFORM_OFFERS_PATH =
  'promotions/admin/promotions?owner=PLATFORM' +
  '&type=CART_DISCOUNT,CO_FUNDED_CAMPAIGN,FLASH_SALE,CUSTOMER_GROUP&limit=100';

interface PromotionRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly testMode: boolean;
  readonly displayStatus: string;
}
const OVER = new Set(['ENDED', 'REJECTED', 'BUDGET_USED_UP']);

type Offers =
  | { readonly kind: 'loading' }
  | { readonly kind: 'off' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly rows: readonly PromotionRow[]; readonly more: boolean };

/**
 * The platform offers an admin may pick: never one that needs a code or a test one (a slide is shown
 * to every buyer), never one that is over. The server checks again on publish.
 */
function usePlatformOffers(asked: boolean): Offers {
  const [offers, setOffers] = useState<Offers>({ kind: 'loading' });
  useEffect(() => {
    if (!asked) return;
    let live = true;
    void callApi<{ items: PromotionRow[]; total: number }>('GET', PLATFORM_OFFERS_PATH).then(
      (result) => {
        if (!live) return;
        if (!result.ok) {
          setOffers({ kind: result.failure.code === 'promotions.disabled' ? 'off' : 'failed' });
          return;
        }
        const { items, total } = result.body;
        setOffers({
          kind: 'ready',
          rows: items.filter(
            (row) => row.code === null && !row.testMode && !OVER.has(row.displayStatus),
          ),
          more: total > items.length,
        });
      },
    );
    return () => {
      live = false;
    };
  }, [asked]);
  return offers;
}

/** A new offer of a kind; a product special starts at the product the slide opens. */
const refOf = (kind: OfferKind, target: SlideTarget | null): SlideOfferRef =>
  kind === 'first-order'
    ? { kind }
    : kind === 'promotion'
      ? { kind, id: '' }
      : { kind, productId: target?.kind === 'product' ? target.id : '' };

/** Where the offer stands now, in the admin's words, or null while it runs. */
export function offerStateText(
  view: SlideOfferView | undefined,
  t: SliderTranslate,
  write: (instant: string) => string,
): string | null {
  // An offer chosen since the last save is checked when the draft is saved.
  if (view === undefined) return t('offer.state.after-save');
  if (view.status === 'unavailable' || view.state === 'unknown') {
    return t('offer.state.unknown');
  }
  if (view.status === 'missing') return t('offer.state.missing');
  if (view.state === 'held') return t(`offer.held.${view.heldBy ?? 'paused'}`);
  if (view.state === 'waiting') return t('offer.state.waiting');
  if (view.state === 'ended') return t('offer.state.ended');
  if (view.state === 'scheduled' && view.startsAt !== null) {
    return t('offer.state.scheduled', { at: write(view.startsAt) });
  }
  return view.endsAt === null ? null : t('offer.state.ends', { at: write(view.endsAt) });
}

/** What the offer line will say, as the site writes it: a price or a reward. */
function lineText(view: SlideOfferView | undefined, t: SliderTranslate, locale: string) {
  const line = view?.line;
  if (line == null) return null;
  const money = (amount: { amount: string; currency: string }) => formatMoney(amount, locale);
  if (line.kind === 'price') {
    return t(line.from ? 'offer.line.from' : 'offer.line.now', { price: money(line.price) });
  }
  return line.reward.kind === 'percent'
    ? t('offer.line.percent', { n: line.reward.bps / 100 })
    : t('offer.line.fixed', { amount: money(line.reward.amount) });
}

/** The offer a slide follows: it is on the site only while that offer runs. */
export function SlideOfferFields({
  when,
  target,
  tools,
  errorAt,
  onChange,
}: {
  readonly when: Extract<SlideWhen, { kind: 'offer' }>;
  readonly target: SlideTarget | null;
  readonly tools: SliderTools;
  readonly errorAt: (place: string) => SliderErrors[string] | undefined;
  readonly onChange: (when: SlideWhen) => void;
}) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  const { offer } = when;
  const { disabled, zone } = tools;
  const offers = usePlatformOffers(offer.kind === 'promotion' && tools.canPickPromotions);
  const view = tools.offers[slideOfferKey(offer)];
  const write = (at: string) => shortInstantInZone(at, locale, view?.timeZone ?? zone, true);
  const missing = errorAt('when.offer') === undefined ? undefined : t('offer.pick');
  const set = (next: SlideOfferRef) => onChange({ ...when, offer: next });
  const chosen = !(
    (offer.kind === 'promotion' && offer.id === '') ||
    (offer.kind === 'product-special' && offer.productId === '')
  );
  const state = chosen ? offerStateText(view, t, write) : null;
  const line = lineText(view, t, locale);

  return (
    <div className="flex min-w-0 flex-col gap-3" data-field="offer">
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium text-fg">{t('offer.kind')}</span>
        <SegmentedControl
          label={t('offer.kind')}
          value={offer.kind}
          disabled={disabled}
          className="w-full [&>*]:flex-1 [&>*]:px-1.5"
          options={OFFER_KINDS.map((value) => ({ value, label: t(`offer.kinds.${value}`) }))}
          onChange={(kind) => set(refOf(kind as OfferKind, target))}
        />
      </div>
      {offer.kind === 'product-special' ? (
        <ProductPickerField
          label={t('offer.product')}
          help={t('offer.product-help')}
          error={missing}
          ids={offer.productId === '' ? [] : [offer.productId]}
          max={1}
          ordered={false}
          disabled={disabled}
          knownNameOf={() => view?.label ?? null}
          onChange={(ids) => set({ kind: 'product-special', productId: ids[0] ?? '' })}
        />
      ) : offer.kind === 'promotion' ? (
        tools.canPickPromotions ? (
          <Select
            label={t('offer.promotion')}
            help={
              offers.kind === 'off'
                ? t('offer.promotions-off')
                : offers.kind === 'failed'
                  ? t('offer.promotions-failed')
                  : offers.kind === 'ready' && offers.more
                    ? t('offer.promotions-more')
                    : t('offer.promotion-help')
            }
            error={missing}
            value={offer.id}
            disabled={disabled || offers.kind !== 'ready'}
            placeholder={t('offer.promotion-none')}
            options={[
              ...(offers.kind === 'ready' ? offers.rows : [])
                .filter((row) => row.id !== offer.id)
                .map((row) => ({ value: row.id, label: row.name })),
              ...(offer.id === ''
                ? []
                : [{ value: offer.id, label: view?.label ?? t('offer.promotion-unnamed') }]),
            ]}
            onChange={(event) => set({ kind: 'promotion', id: event.target.value })}
          />
        ) : (
          <p className="m-0 text-sm text-fg-muted">
            {offer.id === ''
              ? t('offer.promotion-no-access')
              : (view?.label ?? t('offer.promotion-unnamed'))}
          </p>
        )
      ) : (
        <p className="m-0 text-sm text-fg-muted">{t('offer.first-order-help')}</p>
      )}
      {state === null ? null : (
        <p
          className={`m-0 text-sm ${view?.state === 'held' || view?.state === 'ended' || view?.status === 'missing' ? 'text-attention-fg font-medium' : 'text-fg'}`}
          data-offer-state={view?.state ?? 'unknown'}
        >
          {state}
        </p>
      )}
      <SwitchRow
        label={t('offer.show-line')}
        help={line === null ? t('offer.show-line-help') : t('offer.line.example', { line })}
        checked={when.showLine}
        disabled={disabled}
        onCheckedChange={(showLine) => onChange({ ...when, showLine })}
      />
    </div>
  );
}
