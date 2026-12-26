'use client';

import { Banner, Button, Icon, SkeletonRows } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { API_BRANDS, type MergeImpact } from './types.ts';
import { listText } from '../shared/intl.ts';

export type ImpactState =
  | { readonly kind: 'none' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly impact: MergeImpact };

/**
 * Reads what merging `sourceIds` into `targetId` would do, again whenever either changes. An
 * answer for an earlier pick is dropped, so the box never speaks of another brand.
 */
export function useMergeImpact(targetId: string, sourceIds: readonly string[]) {
  const sources = sourceIds.join(',');
  const key = targetId === '' || sources === '' ? '' : `${targetId}:${sources}`;
  const [attempt, setAttempt] = useState(0);
  const [read, setRead] = useState<{
    readonly key: string;
    readonly impact: MergeImpact | null;
  } | null>(null);

  useEffect(() => {
    if (key === '') return;
    let gone = false;
    void callApi<MergeImpact>(
      'GET',
      `${API_BRANDS}/${targetId}/merge-impact?sourceBrandIds=${sources}`,
    ).then((result) => {
      if (gone) return;
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setRead({ key, impact: result.ok ? result.body : null });
    });
    return () => {
      gone = true;
    };
  }, [key, targetId, sources, attempt]);

  const retry = useCallback(() => {
    setRead(null);
    setAttempt((value) => value + 1);
  }, []);
  const state: ImpactState =
    key === ''
      ? { kind: 'none' }
      : read === null || read.key !== key
        ? { kind: 'loading' }
        : read.impact === null
          ? { kind: 'failed' }
          : { kind: 'ready', impact: read.impact };
  return { state, retry };
}

/** The names of a list in quotes, three at most. */
const SHOWN = 3;

/**
 * «What happens» of the merge dialog (brands upgrade 2.5): the products that move, the spellings
 * kept, the Duplicates entries closed, the site content that changes, the page addresses that
 * forward, and how long Undo is there. Nothing is drawn until a brand to keep is picked.
 */
export function MergeImpactBox({
  state,
  onRetry,
}: {
  readonly state: ImpactState;
  readonly onRetry: () => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('brands.impact');
  if (state.kind === 'none') return null;
  if (state.kind === 'loading') return <SkeletonRows label={t('loading')} rows={3} />;
  if (state.kind === 'failed') {
    return (
      <Banner tone="critical">
        <p className="m-0">{t('failed')}</p>
        <Button className="mt-2" variant="secondary" onClick={onRetry}>
          {t('retry')}
        </Button>
      </Banner>
    );
  }
  const { target, sources, totals, undoDays } = state.impact;
  const going = sources.filter((source) => source.refusal === null);
  const refused = sources.filter((source) => source.refusal !== null);
  const repeats = going.filter((source) => source.repeat);
  const quoted = (names: readonly string[]): string =>
    names.length <= SHOWN
      ? listText(
          names.map((name) => `“${name}”`),
          pageLocale,
        )
      : t('and-more', {
          names: listText(
            names.slice(0, SHOWN).map((name) => `“${name}”`),
            pageLocale,
          ),
          count: names.length - SHOWN,
        });
  /** «1 slider (“Home”)»: names only when the caller may see every one of them. */
  const kindOf = (kind: 'sliders' | 'showcases', count: number): string => {
    const named = new Map(
      going.flatMap((source) => (source.content?.[kind] ?? []).map(({ id, name }) => [id, name])),
    );
    const label = t(kind, { count });
    return named.size === count ? `${label} (${quoted([...named.values()])})` : label;
  };

  const lines: ReactNode[] = [];
  if (going.length > 0) {
    if (totals.products > 0) {
      lines.push(
        t('products', { products: totals.products, sellers: totals.sellers, name: target.name }),
      );
    } else if (totals.productsLinked === 0) {
      lines.push(t('no-products'));
    }
    // The merge of a proposal or an archived brand also links what an approval would.
    if (totals.productsLinked > 0) {
      const linking = going.filter((source) => source.productsLinked > 0);
      lines.push(
        t('products-linked', {
          count: totals.productsLinked,
          names: quoted(linking.map((source) => source.name)),
          name: target.name,
        }),
      );
    }
    const spellings = going.flatMap((source) => source.spellings);
    if (spellings.length > 0) {
      lines.push(t('spellings', { count: totals.spellings, names: quoted(spellings) }));
    }
    if (totals.duplicatesClosed > 0) {
      lines.push(t('duplicates', { count: totals.duplicatesClosed }));
    }
    if (totals.content === null) {
      lines.push(t('content-unknown', { name: target.name }));
    } else {
      const parts = [
        ...(totals.content.sliders > 0 ? [kindOf('sliders', totals.content.sliders)] : []),
        ...(totals.content.showcases > 0 ? [kindOf('showcases', totals.content.showcases)] : []),
        ...(totals.content.menuPages > 0 ? [t('menu')] : []),
      ];
      if (parts.length > 0) {
        lines.push(t('content', { parts: listText(parts, pageLocale), name: target.name }));
      }
    }
    const forwards = going.flatMap((source) => (source.redirect === null ? [] : [source.redirect]));
    const [forward] = forwards;
    if (forward !== undefined) {
      lines.push(
        forwards.length === 1
          ? t('forward', { from: `/brands/${forward.from}`, to: `/brands/${forward.to}` })
          : t('forward-many', { count: forwards.length, to: `/brands/${forward.to}` }),
      );
    }
    if (repeats.length > 0) {
      lines.push(t('repeat', { names: quoted(repeats.map((source) => source.name)) }));
    }
    lines.push(<strong key="undo">{t('undo', { days: undoDays })}</strong>);
  }
  return (
    <div className="flex flex-col gap-3">
      {refused.length === 0 ? null : (
        <Banner tone="attention">
          {t('skipped', {
            count: refused.length,
            names: quoted(refused.map((source) => source.name)),
          })}
        </Banner>
      )}
      {lines.length === 0 ? null : (
        <section
          aria-label={t('title')}
          className="rounded-md border border-line bg-subtle p-3 text-sm"
        >
          <h3 className="m-0 text-sm font-semibold text-fg">{t('title')}</h3>
          <ul className="mt-2 mb-0 flex list-none flex-col gap-2 p-0">
            {lines.map((line, index) => (
              <li key={index} className="flex items-start gap-2">
                <Icon name="check" className="mt-0.5 size-4 shrink-0 text-fg-muted" />
                <span className="min-w-0 wrap-anywhere">{line}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
