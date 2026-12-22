'use client';

import { Banner, PreviewModal, Select, type PreviewDevice } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import {
  showcaseTextPrefix,
  useShowcaseTranslations,
  type ShowcaseLanguageTexts,
} from './showcase-translations.tsx';
import { ShowcaseItemField } from './showcase-item-field.tsx';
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
  | { readonly state: 'pick' }
  | { readonly state: 'failed'; readonly invalid: boolean }
  | { readonly state: 'ready'; readonly answer: PreviewAnswer };

/** The amount of a Money (minor units) in the currency's own decimals. */
function formatMoney(money: Money, locale: string): string {
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: money.currency });
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
  return format.format(Number(money.amount) / 10 ** digits);
}

/**
 * The title and subtitle buyers of one language would see (design v5 section 5): a text is replaced
 * only by a Reviewed translation of exactly the English shown, as the buyer read does; the fallback
 * shows its own title. An automatic title (null) stays automatic.
 */
export function previewTextsIn(
  showcaseId: string,
  from: PreviewAnswer['from'],
  shown: { readonly title: string | null; readonly subtitle: string | null },
  language: ShowcaseLanguageTexts | undefined,
): { readonly title: string | null; readonly subtitle: string | null } {
  if (language === undefined) return shown;
  const prefix = showcaseTextPrefix(showcaseId);
  const translated = (kind: string, english: string | null): string | null => {
    if (english === null) return null;
    const row = language.rows.find((candidate) => candidate.key === `${prefix}${kind}`);
    return row !== undefined && row.status === 'reviewed' && row.english === english && row.text
      ? row.text
      : english;
  };
  return from === 'fallback'
    ? { title: translated('fallback-title', shown.title), subtitle: shown.subtitle }
    : { title: translated('title', shown.title), subtitle: translated('subtitle', shown.subtitle) };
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
  showcaseId,
  canTranslate = false,
  related = false,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  /** The draft as the form holds it: content, config, chosen, pinned, excluded. */
  readonly body: Record<string, unknown> | null;
  readonly csrfToken: string;
  readonly unsaved: boolean;
  /** With the translation key, a language picker shows the title as that language's buyers see it. */
  readonly showcaseId?: string;
  readonly canTranslate?: boolean;
  /**
   * The showcase follows the product a buyer has open (a related source): the preview asks which
   * product to imagine open, and reads the rows for it.
   */
  readonly related?: boolean;
}) {
  const t = useTranslations('content.showcases.preview');
  const locale = useLocale();
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [language, setLanguage] = useState('');
  const [product, setProduct] = useState<{ id: string; name: string } | null>(null);
  const translations = useShowcaseTranslations(
    showcaseId ?? '',
    open && canTranslate && showcaseId !== undefined,
  );
  const languages = translations.load.state === 'ready' ? translations.load.languages : [];
  const chosen = languages.find((each) => each.language.code === language);

  useEffect(() => {
    if (!open) return;
    if (body === null) {
      setLoad({ state: 'failed', invalid: true });
      return;
    }
    if (related && product === null) {
      setLoad({ state: 'pick' });
      return;
    }
    let current = true;
    setLoad({ state: 'loading' });
    const sent = related && product !== null ? { ...body, product: product.id } : body;
    void callApi<PreviewAnswer>('POST', PREVIEW_API_PATH, sent, csrfToken).then((result) => {
      if (!current) return;
      if (result.ok) setLoad({ state: 'ready', answer: result.body });
      else {
        setLoad({ state: 'failed', invalid: result.failure.code === 'validation.failed' });
      }
    });
    return () => {
      current = false;
    };
    // The preview is read once per opening (and again for another product); the body is the form
    // at that moment.
  }, [open, product]);

  const drawAnswer = (device: PreviewDevice) => {
    if (load.state === 'pick') return <Banner tone="info">{t('pick-product-first')}</Banner>;
    if (load.state === 'loading') return <p className="text-sm text-fg-muted">{t('loading')}</p>;
    if (load.state === 'failed') {
      return <Banner tone="critical">{t(load.invalid ? 'invalid' : 'failed')}</Banner>;
    }
    const { answer } = load;
    if (answer.showcase === null) return <Banner tone="info">{t('none')}</Banner>;
    const shown = answer.showcase;
    const tiles = shown.tiles ?? [];
    const texts = previewTextsIn(showcaseId ?? '', answer.from, shown, chosen);
    const columns = device === 'mobile' ? 2 : 6;
    return (
      <div
        className={`mx-auto flex min-w-0 flex-col gap-3 ${device === 'mobile' ? 'w-[390px] max-w-full' : 'w-full'}`}
      >
        {languages.length > 0 ? (
          <div className="max-w-xs">
            <Select
              label={t('language')}
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              options={[
                { value: '', label: t('english') },
                ...languages.map((each) => ({
                  value: each.language.code,
                  label: each.language.englishName,
                })),
              ]}
              help={chosen === undefined ? undefined : t('language-note')}
            />
          </div>
        ) : null}
        {answer.from === 'fallback' ? <Banner tone="info">{t('fallback')}</Banner> : null}
        <div
          className="flex flex-col gap-0.5"
          {...(chosen === undefined
            ? {}
            : { lang: chosen.language.code, dir: chosen.language.direction })}
        >
          <h3 className="m-0 text-base font-semibold">{texts.title ?? t('automatic-title')}</h3>
          {texts.subtitle === null ? null : (
            <p className="m-0 text-sm text-fg-muted">{texts.subtitle}</p>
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

  const draw = (device: PreviewDevice) => (
    <div className="flex min-w-0 flex-col gap-4">
      {related ? (
        <ShowcaseItemField
          label={t('open-product')}
          help={t('open-product-help')}
          ids={product === null ? [] : [product.id]}
          max={1}
          ordered={false}
          disabled={false}
          nameOf={(id) => (product?.id === id ? product.name : null)}
          remember={(id, name) => setProduct({ id, name })}
          onChange={(ids) => {
            const [id] = ids;
            // remember() has named the product already when its name is known.
            setProduct((previous) =>
              id === undefined ? null : previous?.id === id ? previous : { id, name: '' },
            );
          }}
        />
      ) : null}
      {drawAnswer(device)}
    </div>
  );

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
