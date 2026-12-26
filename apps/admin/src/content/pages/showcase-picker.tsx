'use client';

import { Banner, Button, Dialog, RadioGroup, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { partsText } from '../../shared/intl.ts';
import { fitsKind, problemOf } from '../showcases/showcase-add-to-page.tsx';
import {
  MAX_SHOWCASES_PER_PAGE,
  NAME_MAX,
  SHOWCASES_API_PATH,
  isKnownLayout,
  isKnownStatus,
  showcaseModuleBody,
  showcasePath,
  type ShowcaseDetail,
} from '../showcases/showcase-types.ts';
import { slotModulesPath, type PageDetail } from './page-types.ts';
import { readLibrary, rowInfoOf, showcaseIdsOf, type ShowcaseListItem } from './showcase-info.ts';
import type { usePageCommand } from './use-page-command.ts';

type Load = 'loading' | 'ready' | 'failed';

/**
 * "Add module" › Showcase: pick one of the library, or make a new draft showcase that takes its
 * place on the page and opens in its own editor. The page shows it to buyers once both are
 * published. A showcase already on the page, or one this place cannot take, is listed but cannot
 * be chosen, with the reason; the API checks every rule again.
 */
export function ShowcasePickerDialog({
  page,
  pageRef,
  slot,
  slotLabel,
  canCreate,
  csrfToken,
  command,
  onPage,
  onClose,
}: {
  readonly page: PageDetail;
  readonly pageRef: string;
  readonly slot: string;
  readonly slotLabel: string;
  /** The reader may edit showcases: New showcase is offered. */
  readonly canCreate: boolean;
  readonly csrfToken: string;
  readonly command: ReturnType<typeof usePageCommand>;
  readonly onPage: (page: PageDetail) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.pages.editor.showcase-picker');
  const status = useTranslations('content.showcases.status');
  const layouts = useTranslations('content.showcases.layout');
  const router = useRouter();
  const [load, setLoad] = useState<Load>('loading');
  const [items, setItems] = useState<readonly ShowcaseListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState('');
  const [making, setMaking] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const inFlight = useRef(false);
  /** A showcase made by an earlier try whose placing failed: the next try places it, not another. */
  const made = useRef<string | null>(null);
  const onThisPage = useMemo(() => new Set(showcaseIdsOf(page)), [page]);
  const full = onThisPage.size >= MAX_SHOWCASES_PER_PAGE;
  const categoryOnly = !fitsKind(slot, 'product');

  useEffect(() => {
    let current = true;
    setLoad('loading');
    void readLibrary().then((library) => {
      if (!current) return;
      if (library === null) {
        setLoad('failed');
        return;
      }
      setItems(library.items.filter((item) => item.status !== 'archived'));
      setTotal(library.total);
      setLoad('ready');
    });
    return () => {
      current = false;
    };
  }, [attempt]);

  const shown = items.filter((item) =>
    item.internalName.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const options = shown.map((item) => {
    const info = rowInfoOf(item);
    const known = isKnownStatus(item.status) ? status(item.status) : status('unknown');
    const layout = item.layout !== null && isKnownLayout(item.layout) ? layouts(item.layout) : null;
    const reason = onThisPage.has(item.id)
      ? t('on-page')
      : !fitsKind(slot, item.content)
        ? t('category-only')
        : null;
    const now =
      info.reason !== null
        ? t(`not-shown.${info.reason}`)
        : info.count === null
          ? null
          : t('shows-now', { count: info.count });
    return {
      value: item.id,
      label: partsText([item.internalName, known, ...(layout === null ? [] : [layout])], locale),
      help: partsText(
        [reason, now].filter((part) => part !== null),
        locale,
      ),
      disabled: reason !== null,
    };
  });

  async function place(showcaseId: string): Promise<boolean> {
    const result = await command.run(
      'POST',
      slotModulesPath(pageRef, slot),
      showcaseModuleBody(showcaseId),
    );
    if (result === null) return false;
    if (!result.ok) {
      setProblem(
        t(
          `problem.${problemOf({
            status: result.problem.status,
            code: result.problem.code,
            details: { fields: result.problem.fields },
          })}`,
        ),
      );
      return false;
    }
    onPage(result.page);
    return true;
  }

  async function add() {
    if (inFlight.current || !canAdd) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const done = await place(chosen);
    inFlight.current = false;
    setPending(false);
    if (done) onClose();
  }

  async function create() {
    if (inFlight.current) return;
    const trimmed = name.trim();
    if (trimmed === '') {
      setNameError(t('name-required'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    setNameError(null);
    let id = made.current;
    if (id === null) {
      const created = await callApi<ShowcaseDetail>(
        'POST',
        SHOWCASES_API_PATH,
        { internalName: trimmed, content: categoryOnly ? 'category' : 'product' },
        csrfToken,
      );
      if (!created.ok) {
        setProblem(t(created.failure.status === 403 ? 'problem.denied' : 'problem.create'));
        inFlight.current = false;
        setPending(false);
        return;
      }
      id = created.body.id;
      made.current = id;
    }
    const placed = await place(id);
    if (placed) {
      // Stays busy until the editor opens: a second press must not place it again.
      router.push(showcasePath(id));
      return;
    }
    inFlight.current = false;
    setPending(false);
    setProblem((earlier) => `${t('made-not-placed')} ${earlier ?? ''}`.trim());
  }

  // A choice that a search has hidden, or that cannot be chosen, is not added.
  const chosenOption = options.find((option) => option.value === chosen);
  const canAdd = chosenOption !== undefined && !chosenOption.disabled && !full && !pending;
  return (
    <Dialog
      open
      title={t('title', { slot: slotLabel })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {making ? (
            <Button loading={pending} disabled={full} onClick={() => void create()}>
              {t('create')}
            </Button>
          ) : (
            <Button loading={pending} disabled={!canAdd} onClick={() => void add()}>
              {t('add')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {full ? <Banner tone="info">{t('full', { max: MAX_SHOWCASES_PER_PAGE })}</Banner> : null}
        {categoryOnly ? <Banner tone="info">{t('category-slot')}</Banner> : null}
        {problem === null ? null : <Banner tone="critical">{problem}</Banner>}
        {making ? (
          <>
            <TextField
              label={t('name')}
              help={t('name-help', { kind: categoryOnly ? 'category' : 'product' })}
              value={name}
              maxLength={NAME_MAX}
              error={nameError ?? undefined}
              onChange={(event) => setName(event.target.value)}
            />
            <div>
              <Button variant="link" disabled={pending} onClick={() => setMaking(false)}>
                {t('back')}
              </Button>
            </div>
          </>
        ) : load === 'loading' ? (
          <p className="m-0 text-sm text-fg-muted">{t('loading')}</p>
        ) : load === 'failed' ? (
          <div className="flex flex-col items-start gap-2">
            <Banner tone="critical">{t('load-failed')}</Banner>
            <Button variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {t('try-again')}
            </Button>
          </div>
        ) : (
          <>
            <TextField
              label={t('search')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            {options.length === 0 ? (
              <p className="m-0 text-sm text-fg-muted">
                {items.length === 0 ? t('empty') : t('no-match')}
              </p>
            ) : (
              <RadioGroup
                legend={t('legend')}
                name="showcase-picker"
                value={chosen}
                options={options}
                disabled={pending}
                onChange={setChosen}
              />
            )}
            {total > 100 ? (
              <p className="m-0 text-sm text-fg-muted">{t('more', { shown: items.length })}</p>
            ) : null}
            {canCreate ? (
              <div>
                <Button
                  variant="secondary"
                  disabled={pending || full}
                  onClick={() => setMaking(true)}
                >
                  {t('new')}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
