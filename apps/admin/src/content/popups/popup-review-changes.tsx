'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { useRowLookup } from '../../shared/picker/picker-lookup.ts';
import { PRODUCTS } from '../../shared/picker/product-picker-field.tsx';
import { useSiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { shortId } from '../../shared/short-id.ts';
import {
  draftToApprove,
  popupChanges,
  type ChangeValue,
  type ChangeWords,
} from './popup-changes.ts';
import { IMAGE_KEYS, popupOfferKey, type PopupDetail, type PopupPage } from './popup-types.ts';

type NameOf = (id: string) => string | null;
interface Props {
  readonly popup: PopupDetail;
  readonly zone: string;
}

/**
 * What the draft changes against the approved version, field by field, or everything it holds when
 * no version was approved yet. The names of categories and products are read only when a page names
 * one; until then, or when they cannot be read, the end of the id stands in.
 */
export function PopupReviewChanges(props: Props) {
  const names = [props.popup.draft, props.popup.live].some((version) =>
    version?.targeting?.pages.some((page) => page.scope === 'category' && page.scopeId !== null),
  );
  return names ? (
    <WithCategoryNames {...props} />
  ) : (
    <ChangesList {...props} categoryNameOf={() => null} />
  );
}

function WithCategoryNames(props: Props) {
  const categories = useSiteCategories();
  return (
    <ChangesList
      {...props}
      categoryNameOf={(id) => {
        const row = categories.rowOf(id);
        return row === null ? null : [...categories.pathOf(id), row.name].join(' › ');
      }}
    />
  );
}

function ChangesList({ popup, zone, categoryNameOf }: Props & { readonly categoryNameOf: NameOf }) {
  const t = useTranslations('content.popups.review');
  const te = useTranslations('content.popups.editor');
  const toffer = useTranslations('content.popups.offer');
  const locale = useLocale();
  const titleId = useId();
  const { live } = popup;
  const draft = draftToApprove(popup);
  const productIds = [draft, live].flatMap((version) =>
    (version?.targeting?.pages ?? []).flatMap((page) =>
      page.scope === 'product' && page.scopeId !== null ? [page.scopeId] : [],
    ),
  );
  const products = useRowLookup([...new Set(productIds)], PRODUCTS);
  if (draft === null) return null;

  const pageOf = (page: PopupPage): string => {
    if (page.scopeId === null) {
      return page.scope === 'category' || page.scope === 'product'
        ? t(`every.${page.scope}`)
        : te(`scope.${page.scope}`);
    }
    const name =
      page.scope === 'category'
        ? categoryNameOf(page.scopeId)
        : page.scope === 'product'
          ? (products.rowOf(page.scopeId)?.name ?? null)
          : null;
    const named = t('page', {
      scope: te(`scope.${page.scope}`),
      name: name ?? `…${shortId(page.scopeId)}`,
    });
    return page.includeSubcategories ? t('with-subcategories', { page: named }) : named;
  };
  const words: ChangeWords = {
    image: (ref) => {
      const known = IMAGE_KEYS.find((key) => key === ref);
      return known === undefined ? t('image', { id: shortId(ref) }) : te(`image-key.${known}`);
    },
    decorative: te('decorative'),
    alignment: (alignment) => te(`alignment-option.${alignment}`),
    offer: (ref) => {
      const kind = toffer(`kinds.${ref.kind}`);
      const label = popup.offers[popupOfferKey(ref)]?.label ?? null;
      return label === null ? kind : t('offer', { kind, name: label });
    },
    devices: (devices) => te(`device.${devices}`),
    area: (id) => `…${shortId(id)}`,
    everyArea: t('every-area'),
    page: pageOf,
    trigger: (timing) =>
      timing.trigger === 'delay'
        ? t('after-seconds', { seconds: timing.delaySeconds })
        : te(`trigger-option.${timing.trigger}`),
    frequency: (timing) =>
      timing.restDays === null
        ? t('frequency-once-closed', { views: timing.maxViews })
        : t('frequency', { views: timing.maxViews, days: timing.restDays }),
    instant: (value) => shortInstantInZone(value, locale, zone),
    withOffer: t('ends-with-offer'),
  };
  const { changes, unchanged, unreadable } = popupChanges(live, draft, words);

  return (
    <section aria-labelledby={titleId} className="flex min-w-0 flex-col gap-2">
      <h3 id={titleId} className="text-sm font-semibold text-fg">
        {live === null
          ? t('first')
          : t('changes', { count: changes.length, version: live.versionNo })}
      </h3>
      {unreadable ? <Banner tone="attention">{t('unreadable')}</Banner> : null}
      {changes.length === 0 ? null : (
        <dl className="m-0 divide-y divide-line rounded-md border border-line text-sm">
          {changes.map(({ field, before, after }) => (
            <div key={field} className="flex min-w-0 flex-col gap-1 px-3 py-2">
              <dt className="font-medium text-fg">{t(`field.${field}`)}</dt>
              {live === null ? (
                <Side value={after} empty={t('empty')} />
              ) : (
                <>
                  <Side
                    tag={te('version-no', { version: live.versionNo })}
                    value={before}
                    empty={t(before === null ? 'not-readable' : 'empty')}
                  />
                  <Side
                    tag={te('version-no', { version: draft.versionNo })}
                    value={after}
                    empty={t('empty')}
                    strong
                  />
                </>
              )}
            </div>
          ))}
        </dl>
      )}
      {unchanged.length === 0 ? null : (
        <p className="m-0 text-sm text-fg-muted">
          {t('unchanged', {
            parts: new Intl.ListFormat(locale, { type: 'unit', style: 'short' }).format(
              unchanged.map((section) => te(`section.${section}`)),
            ),
          })}
        </p>
      )}
    </section>
  );
}

/** One version's value: which version, then its lines. The words tell them apart, not the colour. */
function Side({
  tag,
  value,
  empty,
  strong = false,
}: {
  readonly tag?: string;
  readonly value: ChangeValue | null;
  readonly empty: string;
  readonly strong?: boolean;
}) {
  return (
    <dd className="m-0 flex min-w-0 gap-2">
      {tag === undefined ? null : (
        <span className="w-9 shrink-0 text-fg-muted tabular-nums">{tag}</span>
      )}
      <span className={`min-w-0 flex-1 wrap-anywhere ${strong ? 'text-fg' : 'text-fg-secondary'}`}>
        {value === null || value.length === 0 ? (
          <span className="text-fg-muted">{empty}</span>
        ) : (
          value.map((line, index) => (
            <span key={index} dir="auto" className="block text-start">
              {line}
            </span>
          ))
        )}
      </span>
    </dd>
  );
}
