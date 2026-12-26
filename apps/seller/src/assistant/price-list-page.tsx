'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  CheckboxRow,
  FileButton,
  PageHeader,
  SearchField,
  TextAreaField,
  useConfirm,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatMinor } from '../price/money.ts';
import { ASSISTANT_PATH, newConversationId, type AssistantStatus } from './assistant-logic.ts';
import { PricePhotoCheck, type CheckedTable } from './price-photo-check.tsx';
import {
  CHANGE_SETS_PATH,
  FILE_MAX_BYTES,
  PHOTO_ACCEPT,
  PRICE_FILE_PATH,
  MATCH_STATUSES,
  PRICE_LIST_PATH,
  changeSetNoticeKey,
  failureKey,
  filterRows,
  pageCount,
  pageOf,
  skippedKey,
  statusTone,
  suggestionOf,
  tableText,
  toBase64,
  type PhotoTable,
  type PriceListResult,
  type ResultRow,
  type StatusFilter,
} from './price-list-logic.ts';
import { useNewOffers, type NewOffers } from './price-list-new-offers.tsx';
import { useStagedSuggestions, type StagedSuggestions } from './price-list-suggestions.tsx';

// The seller's price list page (seller assistant design section 5, phase 1 PR 6). The seller pastes
// a table or picks a CSV or XLSX file; the server reads it and matches each row (no model), and this
// page shows the answer: how many rows matched, which need a choice, and, for the Offers the seller
// already sells, the price and stock now beside the list's. Suggestions wait 30 minutes as a change
// set; under each line they are fields the seller keeps, changes or drops, and "Save" sends them
// through the normal price and stock writes (PR 7). Nothing changes an Offer before that.

type Phase =
  | { readonly kind: 'input' }
  | { readonly kind: 'reading' }
  /** A picture or PDF was read into a table; the seller checks it before it is matched. */
  | { readonly kind: 'checking'; readonly table: PhotoTable; readonly matching: boolean }
  | { readonly kind: 'result'; readonly result: PriceListResult };

export function PriceListPage({
  csrfToken,
  maxFileBytes = FILE_MAX_BYTES,
}: {
  readonly csrfToken: string;
  readonly maxFileBytes?: number;
}) {
  const t = useTranslations('price-list');
  const [phase, setPhase] = useState<Phase>({ kind: 'input' });
  const [text, setText] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [includesTax, setIncludesTax] = useState(false);
  const [error, setError] = useState<{ code: string; wait?: number } | null>(null);
  const [fileProblem, setFileProblem] = useState<'too-large' | null>(null);

  // The picture and PDF reading is offered only when the plan and the Market have it (photo-pdf).
  const [photoOn, setPhotoOn] = useState(false);
  useEffect(() => {
    let live = true;
    void callApi<AssistantStatus>('GET', ASSISTANT_PATH).then((answer) => {
      if (live) setPhotoOn(answer.ok && (answer.body?.features ?? []).includes('photo-pdf'));
    });
    return () => {
      live = false;
    };
  }, []);

  const canRead = includesTax && (file !== null || text.trim() !== '') && phase.kind !== 'reading';

  const pick = (files: FileList | null) => {
    const picked = files?.[0] ?? null;
    setFileProblem(picked !== null && picked.size > maxFileBytes ? 'too-large' : null);
    setFile(picked !== null && picked.size <= maxFileBytes ? picked : null);
  };

  const read = async () => {
    if (!canRead) return;
    setError(null);
    setPhase({ kind: 'reading' });
    const source =
      file !== null
        ? { source: 'file', data: toBase64(new Uint8Array(await file.arrayBuffer())) }
        : { source: 'text', text };
    const answer = await callApi<PriceListResult>(
      'POST',
      PRICE_LIST_PATH,
      { ...source, pricesIncludeTax: true, conversationId: newConversationId() },
      csrfToken,
    );
    if (!answer.ok) {
      setError({
        code: answer.failure.code,
        ...(answer.failure.details?.retryAfterSeconds === undefined
          ? {}
          : { wait: answer.failure.details.retryAfterSeconds }),
      });
      setPhase({ kind: 'input' });
      return;
    }
    setPhase({ kind: 'result', result: answer.body });
  };

  /** Step 1 of a picture or PDF: the model copies its table; nothing is matched or saved. */
  const readPhoto = async (files: FileList | null) => {
    const picked = files?.[0] ?? null;
    if (picked === null) return;
    if (picked.size > maxFileBytes) {
      setFileProblem('too-large');
      return;
    }
    setFileProblem(null);
    setError(null);
    setPhase({ kind: 'reading' });
    const answer = await callApi<PhotoTable>(
      'POST',
      PRICE_FILE_PATH,
      { data: toBase64(new Uint8Array(await picked.arrayBuffer())) },
      csrfToken,
    );
    if (!answer.ok) {
      setError({
        code: answer.failure.code,
        ...(answer.failure.details?.retryAfterSeconds === undefined
          ? {}
          : { wait: answer.failure.details.retryAfterSeconds }),
      });
      setPhase({ kind: 'input' });
      return;
    }
    setPhase({ kind: 'checking', table: answer.body, matching: false });
  };

  /** Step 2: the table as the seller checked it goes to the reader as pasted text. */
  const matchChecked = async (table: PhotoTable, checked: CheckedTable) => {
    setError(null);
    setPhase({ kind: 'checking', table, matching: true });
    const answer = await callApi<PriceListResult>(
      'POST',
      PRICE_LIST_PATH,
      {
        source: 'text',
        text: tableText(checked.header, checked.rows),
        pricesIncludeTax: true,
        conversationId: newConversationId(),
      },
      csrfToken,
    );
    if (!answer.ok) {
      setError({
        code: answer.failure.code,
        ...(answer.failure.details?.retryAfterSeconds === undefined
          ? {}
          : { wait: answer.failure.details.retryAfterSeconds }),
      });
      setPhase({ kind: 'checking', table, matching: false });
      return;
    }
    setPhase({ kind: 'result', result: answer.body });
  };

  if (phase.kind === 'checking') {
    return (
      <>
        {error !== null && (
          <Banner tone="critical" title={t('failure.title')}>
            {t(`failure.${failureKey(error.code)}`, { seconds: error.wait ?? 0 })}
          </Banner>
        )}
        <PricePhotoCheck
          table={phase.table}
          busy={phase.matching}
          onMatch={(checked) => void matchChecked(phase.table, checked)}
          onCancel={() => {
            setError(null);
            setPhase({ kind: 'input' });
          }}
        />
      </>
    );
  }

  if (phase.kind === 'result') {
    return (
      <ResultView
        result={phase.result}
        csrfToken={csrfToken}
        onAgain={() => {
          setPhase({ kind: 'input' });
          setFile(null);
          setText('');
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('title')} />
      <Card>
        <div className="flex flex-col gap-4">
          {error !== null && (
            <Banner tone="critical" title={t('failure.title')}>
              {t(`failure.${failureKey(error.code)}`, { seconds: error.wait ?? 0 })}
            </Banner>
          )}
          <TextAreaField
            label={t('paste.label')}
            help={t('paste.help')}
            rows={8}
            value={text}
            disabled={file !== null}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            <FileButton
              accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onFiles={pick}
            >
              {t('file.choose')}
            </FileButton>
            {file !== null && (
              <span className="text-sm">
                {file.name}{' '}
                <button type="button" className="text-sm underline" onClick={() => setFile(null)}>
                  {t('file.remove')}
                </button>
              </span>
            )}
            {fileProblem !== null && (
              <span role="alert" className="text-sm text-critical-fg">
                {t('file.too-large')}
              </span>
            )}
          </div>
          {photoOn && (
            <div className="flex flex-col gap-2">
              <FileButton
                accept={PHOTO_ACCEPT}
                onFiles={(files) => void readPhoto(files)}
                disabled={!includesTax || phase.kind === 'reading'}
              >
                {t('photo.choose')}
              </FileButton>
              <p className="text-sm text-fg-muted">{t('photo.help')}</p>
            </div>
          )}
          <CheckboxRow
            label={t('tax.label')}
            help={t('tax.help')}
            checked={includesTax}
            onChange={(event) => setIncludesTax(event.target.checked)}
          />
          <div>
            <Button onClick={() => void read()} disabled={!canRead}>
              {phase.kind === 'reading' ? t('reading') : t('read')}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}

function ResultView({
  result,
  csrfToken,
  onAgain,
}: {
  readonly result: PriceListResult;
  readonly csrfToken: string;
  readonly onAgain: () => void;
}) {
  const t = useTranslations('price-list');
  const confirm = useConfirm();
  const [status, setStatus] = useState<StatusFilter>('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [discarded, setDiscarded] = useState(false);
  const [discardFailed, setDiscardFailed] = useState(false);

  const shown = useMemo(() => filterRows(result.rows, status, query), [result.rows, status, query]);
  const pages = pageCount(shown.length);
  const rows = pageOf(shown, page);
  const set = result.changeSet;

  const staged = useStagedSuggestions({
    changeSetId: set !== null && !discarded ? set.id : null,
    currency: result.currency,
    csrfToken,
    onDiscard: () => askDiscard(),
  });
  const newOffers = useNewOffers({ rows: result.rows, currency: result.currency, csrfToken });
  const shownLines = rows.map((row) => row.line).join(',');
  const { previewLinesOf, ready } = staged;
  // The prices of the page shown are previewed, and a changed one again once typing pauses.
  useEffect(() => {
    if (!ready || shownLines === '') return;
    const timer = setTimeout(() => previewLinesOf(shownLines.split(',').map(Number)), 400);
    return () => clearTimeout(timer);
  }, [ready, shownLines, previewLinesOf]);

  async function discard() {
    if (set === null) return;
    const answer = await callApi<unknown>(
      'DELETE',
      `${CHANGE_SETS_PATH}/${set.id}`,
      undefined,
      csrfToken,
    );
    if (answer.ok) {
      setDiscarded(true);
      staged.clear();
    } else setDiscardFailed(true);
  }
  const askDiscard = () =>
    confirm.ask({
      title: t('result.discard-title'),
      body: t('result.discard-body'),
      confirmLabel: t('result.discard-yes'),
      cancelLabel: t('result.discard-cancel'),
      onConfirm: () => void discard(),
    });

  return (
    <div className="flex flex-col gap-6">
      {confirm.dialog}
      <PageHeader
        title={t('result.title')}
        actions={
          <Button variant="secondary" onClick={onAgain} aria-label={t('result.another')}>
            {/* The short word keeps the button beside the title on a phone. */}
            <span className="sm:hidden">{t('result.another-short')}</span>
            <span className="hidden sm:inline">{t('result.another')}</span>
          </Button>
        }
      />
      {result.mappingGuessed && (
        <Banner tone="info" title={t('result.guessed-title')}>
          {t('result.guessed', { columns: result.header.join(', ') })}
        </Banner>
      )}
      {set !== null && !discarded && staged.savedCount > 0 && staged.staged === 0 && (
        <Banner tone="success">{t('result.set-saved', { count: staged.savedCount })}</Banner>
      )}
      {set !== null &&
        !discarded &&
        staged.expired &&
        !(staged.savedCount > 0 && staged.staged === 0) && (
          <Banner tone="attention">{t('result.set-expired')}</Banner>
        )}
      {set !== null &&
        !discarded &&
        !staged.expired &&
        staged.savedCount === 0 &&
        staged.ready &&
        staged.staged === 0 && (
          <Banner tone="info">
            {t.rich('result.set-none', {
              discard: (chunks) => (
                <button type="button" className="underline" onClick={askDiscard}>
                  {chunks}
                </button>
              ),
            })}
          </Banner>
        )}
      {set !== null && !discarded && !staged.expired && (!staged.ready || staged.staged > 0) && (
        <Banner
          tone="success"
          title={t('result.set-title', { count: staged.ready ? staged.staged : set.rows })}
        >
          {staged.loadFailed ? t('result.set-text-failed') : t('result.set-text')}{' '}
          <button type="button" className="underline" onClick={askDiscard}>
            {t('result.set-discard')}
          </button>
          {discardFailed && <span role="alert"> {t('result.set-discard-failed')}</span>}
        </Banner>
      )}
      {set !== null && discarded && <Banner tone="info">{t('result.set-discarded')}</Banner>}
      {set === null &&
        result.changeSetNotice !== null &&
        result.changeSetNotice !== 'nothing-to-change' && (
          <Banner tone="attention">
            {t(`result.notice.${changeSetNoticeKey(result.changeSetNotice)}`)}
          </Banner>
        )}
      {newOffers.panel}
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('result.filter')}>
        <Chip
          active={status === 'all'}
          onClick={() => {
            setStatus('all');
            setPage(1);
          }}
        >
          {t('result.all', { count: result.rows.length })}
        </Chip>
        {MATCH_STATUSES.filter((value) => (result.counts[value] ?? 0) > 0).map((value) => (
          <Chip
            key={value}
            active={status === value}
            onClick={() => {
              setStatus(value);
              setPage(1);
            }}
          >
            {t(`status.${value}`)} · {result.counts[value]}
          </Chip>
        ))}
      </div>
      <SearchField
        label={t('result.search')}
        placeholder={t('result.search')}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setPage(1);
        }}
      />
      {rows.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('result.none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="block w-full text-start text-sm md:table">
            <thead className="hidden md:table-header-group">
              <tr className="border-b border-line text-start">
                <th className="py-2 pe-3 text-start">{t('column.line')}</th>
                <th className="py-2 pe-3 text-start">{t('column.product')}</th>
                <th className="py-2 pe-3 text-start">{t('column.list')}</th>
                <th className="py-2 pe-3 text-start">{t('column.match')}</th>
                <th className="py-2 text-start">{t('column.now')}</th>
              </tr>
            </thead>
            <tbody className="block md:table-row-group">
              {rows.map((row) => (
                <Row
                  key={row.line}
                  row={row}
                  currency={result.currency}
                  staged={staged}
                  newOffers={newOffers}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <nav className="flex items-center gap-3" aria-label={t('result.pages')}>
          <Button variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('result.previous')}
          </Button>
          <span className="text-sm">
            {t('result.page', { page: Math.min(page, pages), pages })}
          </span>
          <Button variant="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('result.next')}
          </Button>
        </nav>
      )}
      {result.skipped.length > 0 && (
        <Banner
          tone="attention"
          title={t('result.skipped-title', { count: result.skipped.length })}
        >
          <ul className="list-disc ps-5">
            {result.skipped.slice(0, 20).map((skip) => (
              <li key={skip.line}>
                {t('result.skipped-row', {
                  line: skip.line,
                  reason: t(`skipped.${skippedKey(skip.reason)}`),
                })}
              </li>
            ))}
          </ul>
        </Banner>
      )}
      {staged.bar}
    </div>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  readonly active: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-sm ${active ? 'border-brand bg-brand-bg' : 'border-line'}`}
    >
      {children}
    </button>
  );
}

function Row({
  row,
  currency,
  staged,
  newOffers,
}: {
  readonly row: ResultRow;
  readonly currency: string;
  readonly staged: StagedSuggestions;
  readonly newOffers: NewOffers;
}) {
  const t = useTranslations('price-list');
  const locale = useLocale();
  const money = (minor: string | null) =>
    minor === null ? '–' : formatMinor(minor, currency, locale);
  const name = row.match.product?.name ?? row.name ?? row.sku ?? row.barcode ?? '–';
  const suggestion = suggestionOf(row);
  return (
    <tr className="block border-b border-line py-3 align-top md:table-row md:py-0">
      <td className="block text-xs text-fg-muted md:table-cell md:py-2 md:pe-3 md:text-sm md:text-fg">
        <span className="md:hidden">{t('column.line')} </span>
        {row.line}
      </td>
      <td className="block py-0.5 md:table-cell md:py-2 md:pe-3">
        <div>
          <bdi>{name}</bdi>
        </div>
        <div className="text-xs text-fg-muted">
          {[row.size, row.barcode, row.sku]
            .filter((part) => part !== null && part !== '')
            .join(' · ')}
        </div>
      </td>
      <td className="block py-0.5 md:table-cell md:py-2 md:pe-3">
        <div>
          <span className="text-xs text-fg-muted md:hidden">{t('column.list')}: </span>
          {money(row.priceMinor)}
        </div>
        {row.stock !== null && (
          <div className="text-xs text-fg-muted">{t('column.stock', { count: row.stock })}</div>
        )}
      </td>
      <td className="block py-0.5 md:table-cell md:py-2 md:pe-3">
        <Badge tone={statusTone(row.match.status)}>{t(`status.${row.match.status}`)}</Badge>
        {row.match.status === 'pick-one' && (
          <div className="text-xs text-fg-muted">
            {t('match.candidates', { count: row.match.candidates?.length ?? 0 })}{' '}
            {t('match.pick-one-help')}
          </div>
        )}
        {newOffers.confirmBox(row)}
        {row.match.status === 'cant-sell' && row.match.reason !== undefined && (
          <div className="text-xs text-fg-muted">{t(`match.reason.${row.match.reason}`)}</div>
        )}
      </td>
      {/* A row with no Offer has nothing to show here: on a phone the cell is left out. */}
      <td className={`py-0.5 md:table-cell md:py-2 ${row.current === null ? 'hidden' : 'block'}`}>
        <div className="text-xs text-fg-muted md:hidden">{t('column.now')}</div>
        {staged.ofLine(row.line).length > 0 ? (
          staged.fields(row.line, name)
        ) : (
          <Now row={row} money={money} suggestion={suggestion} />
        )}
      </td>
    </tr>
  );
}

function Now({
  row,
  money,
  suggestion,
}: {
  readonly row: ResultRow;
  readonly money: (minor: string | null) => string;
  readonly suggestion: ReturnType<typeof suggestionOf>;
}) {
  const t = useTranslations('price-list');
  const current = row.current;
  if (current === null) return <span className="text-fg-muted">–</span>;
  if (current.state !== 'ready')
    return <span className="text-sm">{t(`now.${current.state}`)}</span>;
  if (suggestion === null) return <span className="text-sm">{t('now.no-change')}</span>;
  return (
    <div className="text-sm">
      {suggestion.price !== null && (
        <div>
          {t('now.price', { now: money(suggestion.price.now), list: money(suggestion.price.list) })}
        </div>
      )}
      {suggestion.stock !== null && (
        <div>{t('now.stock', { now: suggestion.stock.now ?? 0, list: suggestion.stock.list })}</div>
      )}
    </div>
  );
}
