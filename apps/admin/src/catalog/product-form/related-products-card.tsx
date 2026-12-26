'use client';

import { Button, Card } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { ProductPickerField } from '../../shared/picker/product-picker-field.tsx';
import { listText } from '../../shared/intl.ts';

/** One picked product as the API answers it (related products phase 5). */
export interface RelatedLink {
  readonly productId: string;
  readonly productCode: string;
  readonly name: string | null;
  readonly status: string;
  readonly paused: boolean;
  /** A buyer sees it in the row: published, not paused. */
  readonly shown: boolean;
}
export interface RelatedLinks {
  readonly productId: string;
  readonly max: number;
  readonly links: readonly RelatedLink[];
}

const pathOf = (productId: string) =>
  `catalog/admin/platform-products/${productId}/related-products`;

type State =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly value: RelatedLinks };

/**
 * The Related products card of the platform product form (related products phase 5): the products
 * an admin picks for the "Picked for this product" row of this product's page, in order, up to the
 * API's cap. A removal or a move saves at once and the ticks of the picker save together when it
 * closes, apart from the form's Save bar; the card then shows what the API saved. A kept product that buyers no longer see is named under the
 * list.
 */
export function RelatedProductsCard({
  productId,
  csrfToken,
}: {
  readonly productId: string;
  readonly csrfToken: string;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('catalog.productForm.related');
  const [state, setState] = useState<State>({ kind: 'loading' });
  // The list being saved, shown meanwhile.
  const [pending, setPending] = useState<readonly string[] | null>(null);
  const saving = pending !== null;
  const [note, setNote] = useState<{ readonly tone: 'ok' | 'error'; readonly text: string } | null>(
    null,
  );
  const names = useRef(new Map<string, string>());

  // `quiet` keeps the shown list while it reloads (after a concurrent save), and a failure then
  // leaves it as it is.
  const load = useCallback(
    async (quiet = false) => {
      if (!quiet) setState({ kind: 'loading' });
      const result = await callApi<RelatedLinks>('GET', pathOf(productId));
      if (!result.ok) {
        if (!quiet) setState({ kind: 'failed' });
        return;
      }
      for (const link of result.body.links) {
        if (link.name !== null) names.current.set(link.productId, link.name);
      }
      setState({ kind: 'ready', value: result.body });
    },
    [productId],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind !== 'ready') {
    return (
      <Card title={t('title')}>
        {state.kind === 'loading' ? (
          <p className="m-0 text-sm text-fg-muted" aria-live="polite">
            {t('loading')}
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <p className="m-0 text-sm text-critical-fg">{t('load-failed')}</p>
            <Button type="button" variant="secondary" size="sm" onClick={() => void load()}>
              {t('retry')}
            </Button>
          </div>
        )}
      </Card>
    );
  }

  const { value } = state;
  const ids = value.links.map((link) => link.productId);
  const hidden = value.links.filter((link) => !link.shown);
  const nameOf = (id: string) => names.current.get(id) ?? null;

  const save = async (next: string[], nameOfPick: (id: string) => string) => {
    setPending(next);
    setNote(null);
    const result = await callApi<RelatedLinks>(
      'PUT',
      pathOf(productId),
      { linkedProductIds: next },
      csrfToken,
    );
    setPending(null);
    if (result.ok) {
      for (const link of result.body.links) {
        if (link.name !== null) names.current.set(link.productId, link.name);
      }
      setState({ kind: 'ready', value: result.body });
      setNote({ tone: 'ok', text: t('saved') });
      return;
    }
    // Another admin saved the same list meanwhile: show theirs, and say so.
    if (result.failure.code === 'conflict.retry') {
      void load(true);
      setNote({ tone: 'error', text: t('changed-meanwhile') });
      return;
    }
    const field = result.failure.details?.fields?.[0];
    const index = field?.path.startsWith('linkedProductIds.')
      ? Number(field.path.slice('linkedProductIds.'.length))
      : NaN;
    const refusedId = Number.isInteger(index) ? next[index] : undefined;
    setNote({
      tone: 'error',
      text:
        field?.code === 'not-linkable' && refusedId !== undefined
          ? t('not-linkable', { name: nameOfPick(refusedId) })
          : t('save-failed'),
    });
  };

  return (
    <Card title={t('title')}>
      <ProductPickerField
        label={t('label')}
        help={t('help', { max: value.max })}
        ids={pending ?? ids}
        max={value.max}
        ordered
        disabled={saving}
        knownNameOf={nameOf}
        commitOnClose
        excludeIds={[productId]}
        onChange={(next, nameOfPick) => void save(next, nameOfPick)}
      />
      {hidden.length === 0 ? null : (
        <p className="m-0 text-sm text-fg-muted">
          {t('not-shown', {
            names: listText(
              hidden.map((link) => link.name ?? link.productCode),
              pageLocale,
            ),
          })}
        </p>
      )}
      <p
        className={`m-0 text-sm ${note?.tone === 'error' ? 'text-critical-fg' : 'text-fg-muted'}`}
        aria-live="polite"
      >
        {saving ? t('saving') : <bdi>{note?.text ?? ''}</bdi>}
      </p>
    </Card>
  );
}
