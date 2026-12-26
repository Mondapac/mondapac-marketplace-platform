'use client';

import { Banner, Button, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';
import { listText } from '../shared/intl.ts';
import { BLOCKED_WORDS_PATH, scanHitHref, type ScanAnswer, type ScanHit } from './types.ts';

const P = 'blocked-words.scan';
/** Hits shown; the rest is counted (a list this long wants fixing before it is read). */
const SHOWN = 500;
/** A safety stop on the pages of one source (200 records each: 2,000,000 records). */
const MAX_PAGES = 10_000;

type State =
  | { readonly kind: 'idle' }
  | { readonly kind: 'running'; readonly source: string }
  | { readonly kind: 'done' }
  | { readonly kind: 'stopped' }
  | { readonly kind: 'failed' };

/**
 * Scan existing content (unified blocked words phase 6): reads the sources the API lists one page
 * at a time and lists the records that hold a word of the live list, with a link to each record.
 * Read only: nothing is changed, and the answer never carries a text or a word.
 */
export function ScanDialog({
  csrfToken,
  onClose,
}: {
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations(P);
  const [state, setState] = useState<State>({ kind: 'idle' });
  const [read, setRead] = useState(0);
  const [hits, setHits] = useState<readonly (ScanHit & { readonly label: string })[]>([]);
  const [total, setTotal] = useState(0);
  const stop = useRef(false);
  const running = useRef(false);

  useEffect(
    () => () => {
      stop.current = true;
    },
    [],
  );

  async function run() {
    if (running.current) return;
    running.current = true;
    stop.current = false;
    setRead(0);
    setHits([]);
    setTotal(0);
    let count = 0;
    let found = 0;
    const kept: (ScanHit & { label: string })[] = [];
    try {
      setState({ kind: 'running', source: '' });
      const listed = await callApi<ScanAnswer>('POST', `${BLOCKED_WORDS_PATH}/scan`, {}, csrfToken);
      if (!listed.ok) {
        if (listed.failure.status === 401) window.location.assign('/session-ended');
        setState({ kind: 'failed' });
        return;
      }
      for (const source of listed.body.sources) {
        let after: string | null = null;
        for (let pageNo = 0; pageNo < MAX_PAGES; pageNo += 1) {
          if (stop.current) {
            setState({ kind: 'stopped' });
            return;
          }
          setState({ kind: 'running', source: source.label });
          const answer: ApiResult<ScanAnswer> = await callApi<ScanAnswer>(
            'POST',
            `${BLOCKED_WORDS_PATH}/scan`,
            { source: source.kind, ...(after === null ? {} : { after }) },
            csrfToken,
          );
          if (!answer.ok || answer.body.page === null) {
            if (!answer.ok && answer.failure.status === 401) {
              window.location.assign('/session-ended');
            }
            setState({ kind: 'failed' });
            return;
          }
          const page: NonNullable<ScanAnswer['page']> = answer.body.page;
          count += page.scanned;
          found += page.hits.length;
          for (const hit of page.hits) {
            if (kept.length < SHOWN) kept.push({ ...hit, label: source.label });
          }
          setRead(count);
          setTotal(found);
          setHits([...kept]);
          if (page.next === null) break;
          after = page.next;
        }
      }
      setState({ kind: 'done' });
    } finally {
      running.current = false;
    }
  }

  const busy = state.kind === 'running';
  return (
    <Dialog
      open
      size="default"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          {busy ? (
            <Button
              variant="secondary"
              onClick={() => {
                stop.current = true;
              }}
            >
              {t('stop')}
            </Button>
          ) : (
            <Button onClick={() => void run()}>
              {state.kind === 'idle' ? t('start') : t('again')}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>{t('body')}</p>
        <div aria-live="polite" className="text-sm text-fg-muted">
          {state.kind === 'running'
            ? t('running', { source: state.source, count: read })
            : state.kind === 'done'
              ? t('done', { count: read, hits: total })
              : state.kind === 'stopped'
                ? t('stopped', { count: read })
                : null}
        </div>
        {state.kind === 'failed' ? <Banner tone="critical">{t('failed')}</Banner> : null}
        {state.kind === 'done' && total === 0 ? <p>{t('clean')}</p> : null}
        {hits.length === 0 ? null : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <caption className="sr-only">{t('result')}</caption>
              <thead>
                <tr className="border-b border-line text-fg-muted">
                  <th scope="col" className="py-2 pe-3 text-start font-medium">
                    {t('col.open')}
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">
                    {t('col.source')}
                  </th>
                  <th scope="col" className="py-2 pe-3 text-start font-medium">
                    {t('col.field')}
                  </th>
                  <th scope="col" className="py-2 text-start font-medium">
                    {t('col.categories')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {hits.map((hit) => {
                  const href = scanHitHref(hit);
                  return (
                    <tr
                      key={`${hit.kind}:${hit.recordId}:${hit.field}`}
                      className="border-b border-line"
                    >
                      <td className="py-2 pe-3">
                        {href === null ? null : (
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-medium text-link underline"
                          >
                            {t('open')}
                          </a>
                        )}
                      </td>
                      <td className="py-2 pe-3">{hit.label}</td>
                      <td className="py-2 pe-3" dir="ltr">
                        <code>{hit.field}</code>
                      </td>
                      <td className="py-2 pe-3">
                        {hit.categories.length === 0
                          ? t('no-category')
                          : listText(
                              hit.categories.map((category) => category.name),
                              locale,
                            )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {total > hits.length ? (
          <p className="text-sm">{t('more', { count: total - hits.length })}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
