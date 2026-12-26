'use client';

import { Button, LoadError } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { partsText } from '../shared/intl.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import type { TaxRuleHistoryBody, TaxRuleVersion } from './types.ts';

const isHistory = (body: unknown): body is TaxRuleHistoryBody =>
  typeof body === 'object' && body !== null && Array.isArray((body as TaxRuleHistoryBody).items);

/** The versions of a category's tax rule, newest first, read when they are asked for. */
export function CategoryTaxHistory({
  path,
  version,
  labelOf,
}: {
  readonly path: string;
  /** The rule's version now; 0 has no history. */
  readonly version: number;
  readonly labelOf: (code: string | null) => string;
}) {
  const t = useTranslations('categories.tax');
  const locale = useLocale();
  const instant = useInstant();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<readonly TaxRuleVersion[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'failed'>('idle');

  async function read(after: number | null) {
    setState('loading');
    const answer = await callApi<TaxRuleHistoryBody>(
      'GET',
      `${path}/history${after === null ? '' : `?after=${after}`}`,
    );
    if (answer.ok && isHistory(answer.body)) {
      const { body } = answer;
      setItems((was) => (after === null ? body.items : [...was, ...body.items]));
      setNext(body.next);
      setState('ready');
      return;
    }
    if (!answer.ok && answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setState('failed');
  }

  if (version === 0) return <p className="m-0 text-sm text-fg-muted">{t('history-none')}</p>;
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        variant="secondary"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => {
          setOpen(!open);
          if (!open && state === 'idle') void read(null);
        }}
      >
        {open ? t('history-hide') : t('history-show', { n: version })}
      </Button>
      <div id={listId} hidden={!open} className="flex w-full flex-col items-start gap-2">
        {items.length === 0 ? null : (
          <ol
            aria-label={t('history')}
            className="m-0 flex w-full list-none flex-col divide-y divide-line rounded-md border border-line p-0"
          >
            {items.map((item) => (
              <li key={item.version} className="flex flex-col gap-1 px-4 py-3 text-sm">
                <span className="font-medium">
                  {t('history-version', { version: item.version })}:{' '}
                  {item.choice === 'parent' ? (
                    t('use-parent')
                  ) : (
                    <bdi>{labelOf(item.taxCategoryCode)}</bdi>
                  )}
                </span>
                <span className="text-fg-muted">
                  {partsText(
                    [item.by.displayName ?? t('unknown-author'), instant(item.at)],
                    locale,
                    ', ',
                  )}
                </span>
                <span className="break-words">
                  <bdi>{item.reason}</bdi>
                </span>
              </li>
            ))}
          </ol>
        )}
        {state === 'loading' ? (
          <p role="status" className="m-0 text-sm text-fg-muted">
            {t('history-loading')}
          </p>
        ) : null}
        {state === 'failed' ? (
          <LoadError
            message={t('history-error')}
            retryLabel={t('retry')}
            onRetry={() => void read(items.length === 0 ? null : next)}
            className="p-0"
          />
        ) : null}
        {state === 'ready' && next !== null ? (
          <Button variant="secondary" onClick={() => void read(next)}>
            {t('history-more')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
