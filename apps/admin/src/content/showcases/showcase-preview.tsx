'use client';

import { Banner, PreviewModal, type PreviewDevice } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { PREVIEW_API_PATH } from './showcase-types.ts';

interface Money {
  readonly amount: string;
  readonly currency: string;
}
interface PreviewItem {
  readonly productId: string;
  readonly name: string;
  readonly sellerName: string | null;
  readonly price: Money | null;
  readonly priceFrom: boolean;
  readonly rank: number | null;
  readonly special: { readonly regularPrice: Money | null } | null;
}
interface PreviewShowcase {
  readonly title: string | null;
  readonly subtitle: string | null;
  readonly layout: string;
  readonly rows: number | null;
  readonly ranked: boolean;
  readonly items: readonly PreviewItem[];
  /** Brand and category content: the names that would show (no pictures here). */
  readonly tiles?: readonly { readonly id: string; readonly name: string }[];
}
interface PreviewAnswer {
  readonly from: 'source' | 'fallback' | 'none';
  readonly showcase: PreviewShowcase | null;
}

type Load =
  | { readonly state: 'loading' }
  | { readonly state: 'failed'; readonly invalid: boolean }
  | { readonly state: 'ready'; readonly answer: PreviewAnswer };

/** The amount of a Money (minor units) in the currency's own decimals. */
function formatMoney(money: Money, locale: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(Number(money.amount) / 10 ** digits);
}

/**
 * The Preview of the showcase as it stands in the form, unsaved changes included: what buyers
 * would see now, drawn as plain cards at the width of a desktop or a phone. It is a check of the
 * content (items, order, prices, rank numbers), not of the storefront's styling.
 */
export function ShowcasePreview({
  open,
  onClose,
  body,
  csrfToken,
  unsaved,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The draft as the form holds it: content, config, chosen, pinned, excluded. */
  readonly body: Record<string, unknown> | null;
  readonly csrfToken: string;
  readonly unsaved: boolean;
}) {
  const t = useTranslations('content.showcases.preview');
  const locale = useLocale();
  const [load, setLoad] = useState<Load>({ state: 'loading' });

  useEffect(() => {
    if (!open) return;
    if (body === null) {
      setLoad({ state: 'failed', invalid: true });
      return;
    }
    let current = true;
    setLoad({ state: 'loading' });
    void callApi<PreviewAnswer>('POST', PREVIEW_API_PATH, body, csrfToken).then((result) => {
      if (!current) return;
      if (result.ok) setLoad({ state: 'ready', answer: result.body });
      else {
        setLoad({ state: 'failed', invalid: result.failure.code === 'validation.failed' });
      }
    });
    return () => {
      current = false;
    };
    // The preview is read once per opening; the body is the form at that moment.
  }, [open]);

  const draw = (device: PreviewDevice) => {
    if (load.state === 'loading') return <p className="text-sm text-fg-muted">{t('loading')}</p>;
    if (load.state === 'failed') {
      return <Banner tone="critical">{t(load.invalid ? 'invalid' : 'failed')}</Banner>;
    }
    const { answer } = load;
    if (answer.showcase === null) return <Banner tone="info">{t('none')}</Banner>;
    const shown = answer.showcase;
    const tiles = shown.tiles ?? [];
    const columns = device === 'mobile' ? 2 : 6;
    return (
      <div
        className={`mx-auto flex min-w-0 flex-col gap-3 ${device === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'}`}
      >
        {answer.from === 'fallback' ? <Banner tone="info">{t('fallback')}</Banner> : null}
        <div className="flex flex-col gap-0.5">
          <h3 className="m-0 text-base font-semibold">{shown.title ?? t('automatic-title')}</h3>
          {shown.subtitle === null ? null : (
            <p className="m-0 text-sm text-fg-muted">{shown.subtitle}</p>
          )}
        </div>
        {tiles.length > 0 ? (
          <ul
            className="m-0 grid list-none gap-3 p-0"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {tiles.map((tile) => (
              <li
                key={tile.id}
                className="flex min-w-0 items-center justify-center rounded-md border border-line p-3 text-center"
              >
                <span className="line-clamp-2 text-sm font-medium text-fg">{tile.name}</span>
              </li>
            ))}
          </ul>
        ) : null}
        <ul
          className="m-0 grid list-none gap-3 p-0"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {shown.items.map((item) => (
            <li
              key={item.productId}
              className="flex min-w-0 flex-col gap-1 rounded-md border border-line p-2"
            >
              {item.rank === null ? null : (
                <span className="text-xs font-semibold text-fg-muted">#{item.rank}</span>
              )}
              <span className="line-clamp-2 text-sm text-fg">{item.name}</span>
              {item.sellerName === null ? null : (
                <span className="truncate text-xs text-fg-muted">{item.sellerName}</span>
              )}
              {item.price === null ? null : (
                <span className="text-sm font-semibold text-fg">
                  {item.priceFrom ? `${t('from')} ` : ''}
                  {formatMoney(item.price, locale)}
                </span>
              )}
              {item.special?.regularPrice == null ? null : (
                <span className="text-xs text-fg-muted line-through">
                  {formatMoney(item.special.regularPrice, locale)}
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="m-0 text-sm text-fg-muted">
          {t('count', { count: tiles.length > 0 ? tiles.length : shown.items.length })}
        </p>
      </div>
    );
  };

  return (
    <PreviewModal
      open={open}
      onClose={onClose}
      title={t('title')}
      unsavedNote={unsaved ? t('unsaved') : undefined}
      labels={{
        desktop: t('desktop'),
        mobile: t('mobile'),
        device: t('device'),
        close: t('close'),
      }}
    >
      {draw}
    </PreviewModal>
  );
}
