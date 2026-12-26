'use client';

import { Banner, Button, SegmentedControl, type SearchSelectOption } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstantInZone } from '../../shared/format.ts';
import { PickerField } from '../../shared/picker/picker-field.tsx';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import {
  POPUP_OFFER_HOLDS,
  POPUP_OFFER_KINDS,
  SIGN_UP_OFFER_KINDS,
  namesOffer,
  type PopupOfferKind,
  type PopupOfferRef,
  type PopupOfferView,
} from './popup-types.ts';
import type { PopupOffers } from './use-popup-offers.ts';

type Translate = ReturnType<typeof useTranslations<'content.popups.offer'>>;
type Write = (instant: string) => string;

/** A new link of a kind; a platform offer or a product is still to be chosen. */
const refOf = (kind: PopupOfferKind): PopupOfferRef =>
  kind === 'first-order'
    ? { kind }
    : kind === 'promotion'
      ? { kind, id: '' }
      : { kind, productId: '' };

/** Why the offer is held; a reason this panel does not know reads as a plain hold. */
const holdOf = (view: PopupOfferView): (typeof POPUP_OFFER_HOLDS)[number] | 'unknown' =>
  POPUP_OFFER_HOLDS.find((hold) => hold === view.heldBy) ?? 'unknown';

/** How the offer stands in a few words, beside its name in the list; undefined while it runs. */
function noteOf(view: PopupOfferView, t: Translate, write: Write): string | undefined {
  if (view.status !== 'found') return undefined;
  if (view.state === 'held') return t(`note.${holdOf(view)}`);
  if (view.state === 'scheduled' && view.startsAt !== null) {
    return t('note.scheduled', { at: write(view.startsAt) });
  }
  return view.state === 'ended' ? t('note.ended') : undefined;
}

/** Why buyers do not see the popup now because of its offer, or that they do. */
function stateOf(
  view: PopupOfferView,
  t: Translate,
  write: Write,
): { readonly tone: 'plain' | 'attention' | 'critical'; readonly text: string } {
  if (view.status === 'missing') return { tone: 'critical', text: t('state.missing') };
  switch (view.state) {
    case 'held':
      return { tone: 'attention', text: t(`held.${holdOf(view)}`) };
    case 'ended':
      return { tone: 'critical', text: t('state.ended') };
    case 'waiting':
      return {
        tone: 'attention',
        text: t(view.label === null ? 'state.product-hidden' : 'state.waiting'),
      };
    case 'scheduled':
      return {
        tone: 'attention',
        text:
          view.startsAt === null
            ? t('state.scheduled')
            : t('state.scheduled-at', { at: write(view.startsAt) }),
      };
    case 'live':
      return {
        tone: 'plain',
        text:
          view.endsAt === null
            ? t('state.live')
            : t('state.live-until', { at: write(view.endsAt) }),
      };
    default:
      return { tone: 'attention', text: t('state.unknown') };
  }
}

/** The holds of the first-order discount, which a sign-up form has words of its own for. */
const SIGN_UP_HOLDS = [
  'promotions-off',
  'first-order-off',
  'tax-ruling',
  'budget-too-small',
  'budget-used-up',
] as const;

/** How the discount of a sign-up form stands: the form is never hidden with it, only without it. */
function signUpStateOf(
  view: PopupOfferView,
  changed: boolean,
  t: Translate,
): ReturnType<typeof stateOf> {
  if (view.status === 'missing') return { tone: 'critical', text: t('sign-up.missing') };
  if (changed) return { tone: 'attention', text: t('sign-up.changed') };
  if (view.state === 'live') return { tone: 'plain', text: t('sign-up.live') };
  if (view.state === 'unknown') return { tone: 'attention', text: t('state.unknown') };
  const hold = SIGN_UP_HOLDS.find((each) => each === view.heldBy) ?? 'unknown';
  return { tone: 'attention', text: t(`sign-up.held.${hold}`) };
}

/** How a linked offer stands now: a plain line while it runs, else a banner with the reason. */
export function PopupOfferState({
  view,
  zone,
  signUp,
  changed,
}: {
  readonly view: PopupOfferView;
  readonly zone: string;
  /** Of a sign-up form. */
  readonly signUp: boolean;
  /** It is another discount than the form was saved with. */
  readonly changed: boolean;
}) {
  const t = useTranslations('content.popups.offer');
  const locale = useLocale();
  const { tone, text } = signUp
    ? signUpStateOf(view, changed, t)
    : stateOf(view, t, (at) => shortInstantInZone(at, locale, view.timeZone ?? zone, true));
  return tone === 'plain' ? (
    <p className="m-0 text-sm text-fg">{text}</p>
  ) : (
    <Banner tone={tone}>{text}</Banner>
  );
}

/**
 * The offer a popup advertises: none, the first-order discount, one platform offer (searched by
 * name) or a product on special. The amount and the terms are written by the server from the offer
 * and cannot be edited; under them stands how the offer is now and why buyers would not see it. A
 * sign-up form has the first-order discount or none.
 */
export function PopupOfferFields({
  offer,
  offers,
  zone,
  disabled,
  error,
  signUp,
  changed,
  onChange,
}: {
  readonly offer: PopupOfferRef | null;
  readonly offers: PopupOffers;
  readonly zone: string;
  readonly disabled: boolean;
  readonly error: string | undefined;
  readonly signUp: boolean;
  /** Of a sign-up form: it was saved with another discount than this one. */
  readonly changed: boolean;
  readonly onChange: (offer: PopupOfferRef | null) => void;
}) {
  const t = useTranslations('content.popups.offer');
  const locale = useLocale();
  const named = offer !== null && namesOffer(offer);
  const view = named ? offers.viewOf(offer) : undefined;
  const off = offers.promotions === 'off';
  const failed = !disabled && offers.kind === 'failed';
  const none =
    offers.kind === 'ready' &&
    !off &&
    offers.answers === '' &&
    offers.platform.length === 0 &&
    !offers.more;
  const nameOf = (of: PopupOfferView | undefined) =>
    of?.label ?? t(of?.status === 'missing' ? 'removed' : 'unnamed');
  // The chosen offer by its name; its amount and state stand under the field.
  const optionOf = (id: string): SearchSelectOption => ({
    value: id,
    label: nameOf(offers.viewOf({ kind: 'promotion', id })),
  });
  const offered = offers.platform.flatMap((each): SearchSelectOption[] => {
    if (each.ref.kind !== 'promotion') return [];
    const note = noteOf(each, t, (at) =>
      shortInstantInZone(at, locale, each.timeZone ?? zone, true),
    );
    return [
      {
        ...optionOf(each.ref.id),
        ...(each.offerText === null ? {} : { description: each.offerText }),
        ...(note === undefined ? {} : { note }),
      },
    ];
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        <SegmentedControl
          label={t('kind')}
          value={offer?.kind ?? 'none'}
          disabled={disabled}
          className="w-full flex-wrap [&>button]:flex-auto"
          options={(signUp ? SIGN_UP_OFFER_KINDS : POPUP_OFFER_KINDS).map((kind) => ({
            value: kind,
            label: t(`kinds.${kind}`),
            // Nothing of promotions can run while they are off; what is linked already stays.
            disabled:
              off && (kind === 'first-order' || kind === 'promotion') && offer?.kind !== kind,
          }))}
          onChange={(value) => {
            const kind = POPUP_OFFER_KINDS.find((each) => each === value);
            if (kind === undefined || kind === (offer?.kind ?? 'none')) return;
            onChange(kind === 'none' ? null : refOf(kind));
          }}
        />
        <p className="m-0 text-sm text-fg-muted">
          {signUp
            ? t(
                offer !== null
                  ? 'sign-up.help'
                  : off
                    ? 'sign-up.promotions-off'
                    : 'sign-up.help-none',
              )
            : off
              ? t('promotions-off')
              : t(`kind-help.${offer?.kind ?? 'none'}`)}
        </p>
        {signUp && error !== undefined ? (
          <p role="alert" className="m-0 text-sm text-critical-fg">
            {error}
          </p>
        ) : null}
      </div>
      {failed ? (
        <Banner tone="attention">
          <span className="flex flex-wrap items-center gap-x-2">
            {t('failed')}
            <Button type="button" variant="link" size="sm" onClick={offers.retry}>
              {t('retry')}
            </Button>
          </span>
        </Banner>
      ) : null}
      {offer?.kind === 'promotion' ? (
        none && offer.id === '' ? (
          <p
            className={`m-0 text-sm ${error === undefined ? 'text-fg-muted' : 'text-critical-fg'}`}
          >
            {t('none-available')}
          </p>
        ) : (
          <PickerField
            kind="offer"
            label={t('kinds.promotion')}
            help={offers.more ? t('promotion-more') : t('promotion-help')}
            error={error}
            ids={offer.id === '' ? [] : [offer.id]}
            max={1}
            ordered={false}
            disabled={disabled}
            source={{
              optionOf,
              offered,
              loading: offers.kind === 'loading',
              failed: failed ? { text: t('failed-short'), onRetry: offers.retry } : undefined,
              server: {
                answers: offers.answers,
                onSearch: offers.search,
                total: null,
                more: offers.more,
                searching: offers.kind === 'loading',
                // Every offer an answer named is kept already.
                rememberFound: () => undefined,
              },
            }}
            onChange={(ids) => onChange({ kind: 'promotion', id: ids[0] ?? '' })}
          />
        )
      ) : null}
      {offer?.kind === 'product-special' ? (
        <ProductPickerField
          label={t('product')}
          help={t('product-help')}
          error={error}
          ids={offer.productId === '' ? [] : [offer.productId]}
          max={1}
          ordered={false}
          disabled={disabled}
          knownNameOf={() => view?.label ?? null}
          onChange={(ids) => onChange({ kind: 'product-special', productId: ids[0] ?? '' })}
        />
      ) : null}
      {view === undefined ? (
        named && !disabled && offers.kind === 'loading' ? (
          <p className="m-0 text-sm text-fg-muted">{t('checking')}</p>
        ) : null
      ) : (
        <div className="flex min-w-0 flex-col gap-2" data-offer-state={view.state}>
          {view.offerText === null ? null : (
            <div className="flex min-w-0 flex-col gap-0.5 rounded-md bg-muted p-3">
              <p dir="auto" className="m-0 break-words text-sm text-fg">
                <span className="font-semibold">{view.offerText}</span>
                {view.terms === null ? null : ` · ${view.terms}`}
              </p>
              <p className="m-0 text-xs text-fg-muted">{t('written')}</p>
            </div>
          )}
          <PopupOfferState view={view} zone={zone} signUp={signUp} changed={changed} />
        </div>
      )}
    </div>
  );
}
