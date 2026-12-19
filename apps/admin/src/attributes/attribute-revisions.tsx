'use client';

import {
  Button,
  ExportDialog,
  ListColumnsPanel,
  ListFilterPanel,
  RevisionTimeline,
  Switch,
  SuperList,
  SuperTable,
  changesColumns,
  CHANGES_OPTIONAL_COLUMNS,
  listSkeletonRowCount,
  saveFile,
  toast,
  useListLoading,
  useSuperListQuery,
  type ChangeRowView,
  type ChangesOptionalColumn,
  type ExportFormat,
  type RevisionChangeView,
  type RevisionGroup,
  type RevisionTimelineItem,
  type RevisionTimelineLabels,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { formatInstant } from '../shared/format.ts';
import {
  API_ATTRIBUTES,
  REVISION_GROUP_NAMES,
  type ChangeListAnswer,
  type ChangeListRow,
  type RevisionAuthor,
  type RevisionGroupName,
  type RevisionListAnswer,
  type RevisionListItem,
  type HistoryChangeRow,
} from './types.ts';

type View = 'timeline' | 'changes';

const REVISION_PAGE = 20;
const CHANGE_PAGE = 50;
const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface ChangesQuery {
  readonly page: number;
  readonly q: string;
  readonly group: RevisionGroupName | '';
  readonly revision: number | null;
}
const DEFAULT_CHANGES: ChangesQuery = { page: 1, q: '', group: '', revision: null };

function queryString(values: Readonly<Record<string, string | number | null | undefined>>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

/**
 * The History tab of an attribute (revision history design, phase 1): the Timeline of collapsed
 * revision cards and the Changes view, a super list with one row per change, search, a type
 * filter, removable chips, column choice and CSV or XLSX export. Both read only what they show:
 * revisions twenty at a time, the changes of a card when it opens.
 */
export function AttributeRevisions({ attributeId }: { readonly attributeId: string }) {
  const t = useTranslations('attributes.revisions');
  const [view, setView] = useState<View>('timeline');
  const [focus, setFocus] = useState<{ revision: number; group: RevisionGroupName } | null>(null);
  const base = `${API_ATTRIBUTES}/${encodeURIComponent(attributeId)}`;

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t('views')} className="flex gap-2">
        {(['timeline', 'changes'] as const).map((id) => (
          <Button
            key={id}
            variant={view === id ? 'primary' : 'secondary'}
            size="sm"
            aria-pressed={view === id}
            onClick={() => {
              if (id === 'timeline') setFocus(null);
              setView(id);
            }}
          >
            {t(`view.${id}`)}
          </Button>
        ))}
      </div>
      {view === 'timeline' ? (
        <TimelineView
          base={base}
          onShowAll={(revision, group) => {
            setFocus({ revision, group });
            setView('changes');
          }}
        />
      ) : (
        <ChangesView base={base} focus={focus} />
      )}
    </div>
  );
}

function useAuthorText() {
  const t = useTranslations('attributes.revisions');
  return useCallback(
    (by: RevisionAuthor): string =>
      by.kind === 'system' || by.kind === 'platform'
        ? t('who.platform')
        : (by.displayName ?? t('who.former')),
    [t],
  );
}

function useCountText() {
  const t = useTranslations('attributes.revisions');
  return useCallback(
    (item: RevisionListItem): string => {
      if (item.created) return t('created');
      if (item.summary.length === 0) return t('no-changes');
      const parts = item.summary
        .slice(0, 3)
        .map((entry) => t(`summary.${entry.group}`, { count: entry.count }));
      const more = item.summary.length - 3;
      return more > 0
        ? `${parts.join(' · ')} ${t('summary.more', { count: more })}`
        : parts.join(' · ');
    },
    [t],
  );
}

function TimelineView({
  base,
  onShowAll,
}: {
  readonly base: string;
  readonly onShowAll: (revision: number, group: RevisionGroupName) => void;
}) {
  const t = useTranslations('attributes.revisions');
  const locale = useLocale();
  const authorText = useAuthorText();
  const countText = useCountText();
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [items, setItems] = useState<readonly RevisionListItem[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [bulkOnly, setBulkOnly] = useState(false);
  const latest = useRef(0);

  const load = useCallback(
    async (after: number | null, replace: boolean) => {
      const ticket = ++latest.current;
      if (replace) setState('loading');
      else setMore(true);
      const result = await callApi<RevisionListAnswer>(
        'GET',
        `${base}/revisions${queryString({
          limit: REVISION_PAGE,
          after,
          bulkOnly: bulkOnly ? 'true' : null,
        })}`,
      );
      if (ticket !== latest.current) return;
      setMore(false);
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        if (replace) setState('error');
        else toast.error(t('error.more'));
        return;
      }
      setItems((current) => (replace ? result.body.items : [...current, ...result.body.items]));
      setNext(result.body.next);
      setState('ready');
    },
    [base, bulkOnly, t],
  );

  useEffect(() => {
    void load(null, true);
  }, [load]);

  const loadGroup = useCallback(
    async (
      revision: number,
      group: RevisionGroup,
      limit: number,
    ): Promise<readonly RevisionChangeView[] | null> => {
      const result = await callApi<ChangeListAnswer>(
        'GET',
        `${base}/changes${queryString({ revision, group, limit })}`,
      );
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return null;
      }
      return result.ok ? result.body.items.map(changeViewOf) : null;
    },
    [base],
  );

  const timelineItems: readonly RevisionTimelineItem[] = useMemo(
    () =>
      items.map((item) => ({
        no: item.no,
        title: t('revision', { number: item.no }),
        summary: countText(item),
        meta: `${authorText(item.by)} · ${formatInstant(item.at, locale)}`,
        bulk: item.bulk,
        created: item.created,
        counts: item.summary,
      })),
    [items, t, countText, authorText, locale],
  );

  const labels: RevisionTimelineLabels = {
    title: (group) => t(`group.${group}`),
    field: t('col.field'),
    before: t('col.before'),
    after: t('col.after'),
    showAll: (count) => t('show-all', { count }),
    added: t('sign.added'),
    removed: t('sign.removed'),
    bulk: t('bulk'),
    expandAll: t('expand-all'),
    loadMore: t('load-more'),
    loading: t('loading'),
    empty: t('empty'),
    error: t('error.load'),
    retry: t('retry'),
    changesError: t('error.changes'),
    showing: t('showing', { count: items.length }),
    listLabel: t('list'),
  };

  return (
    <div className="flex flex-col gap-3">
      <label className="inline-flex items-center gap-2 text-sm text-fg max-lg:min-h-11">
        <Switch checked={bulkOnly} onCheckedChange={(checked) => setBulkOnly(checked)} />
        {t('only-bulk')}
      </label>
      <RevisionTimeline
        state={state}
        items={timelineItems}
        hasMore={next !== null}
        loadingMore={more}
        labels={labels}
        loadGroup={loadGroup}
        onLoadMore={() => void load(next, false)}
        onRetry={() => void load(null, true)}
        onShowAll={(revision, group) => onShowAll(revision, group)}
      />
    </div>
  );
}

function changeViewOf(row: HistoryChangeRow): RevisionChangeView {
  return {
    group: row.group,
    label: row.label,
    item: row.item,
    locale: row.locale,
    before: row.before,
    after: row.after,
  };
}

function ChangesView({
  base,
  focus,
}: {
  readonly base: string;
  readonly focus: { revision: number; group: RevisionGroupName } | null;
}) {
  const t = useTranslations('attributes.revisions');
  const tl = useTranslations('customers.list');
  const tload = useTranslations('load');
  const locale = useLocale();
  const authorText = useAuthorText();
  const [rows, setRows] = useState<readonly ChangeListRow[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [answered, setAnswered] = useState(false);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [columns, setColumns] =
    useState<readonly ChangesOptionalColumn[]>(CHANGES_OPTIONAL_COLUMNS);
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const latest = useRef(0);

  const list = useSuperListQuery<ChangesQuery>({
    defaultQuery:
      focus === null
        ? DEFAULT_CHANGES
        : { ...DEFAULT_CHANGES, revision: focus.revision, group: focus.group },
    forView: () => DEFAULT_CHANGES,
    withView: (current) => current,
    searchOf: (current) => current.q,
    withSearch: (current, q) => ({ ...current, q, page: 1 }),
  });
  const { query } = list;

  const filterString = useCallback(
    (extra: Record<string, string | number | null>) =>
      queryString({
        q: query.q === '' ? null : query.q,
        group: query.group === '' ? null : query.group,
        revision: query.revision,
        ...extra,
      }),
    [query],
  );

  const load = useCallback(
    async (after: string | null) => {
      const ticket = ++latest.current;
      setLoading(true);
      setFailed(false);
      const result = await callApi<ChangeListAnswer>(
        'GET',
        `${base}/changes${filterString({ limit: CHANGE_PAGE, after })}`,
      );
      if (ticket !== latest.current) return;
      setLoading(false);
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        setFailed(true);
        return;
      }
      setRows((current) =>
        after === null ? result.body.items : [...current, ...result.body.items],
      );
      setNext(result.body.next);
      setAnswered(true);
    },
    [base, filterString],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const status = useListLoading(loading && rows.length === 0, answered);

  async function exportFile(format: ExportFormat) {
    setExporting(true);
    const work = (async () => {
      let response: Response;
      try {
        response = await fetch(`/api/${base}/changes/export${filterString({ format })}`, {
          credentials: 'same-origin',
          cache: 'no-store',
          headers: { accept: 'text/csv, application/json' },
        });
      } catch {
        throw new Error('unavailable');
      }
      if (response.status === 401) {
        window.location.assign('/session-ended');
        throw new Error('unavailable');
      }
      if (!response.ok) {
        const code = (
          (await response.json().catch((): unknown => null)) as { code?: string } | null
        )?.code;
        throw new Error(code === 'batch.too-large' ? 'too-large' : 'unavailable');
      }
      const day = new Date().toISOString().slice(0, 10);
      saveFile(
        format === 'xlsx'
          ? new Blob([await response.arrayBuffer()], { type: XLSX_TYPE })
          : new Blob([await response.text()], { type: 'text/csv;charset=utf-8' }),
        `attribute-changes-${day}.${format}`,
      );
    })();
    try {
      await toast.promise(
        work,
        {
          pending: t('export.pending'),
          success: () => t('export.done'),
          error: (error: unknown) =>
            error instanceof Error && error.message === 'too-large'
              ? t('export.error.too-large')
              : t('export.error.unavailable'),
        },
        { id: 'attribute-changes-export' },
      );
    } catch {
      // The toast says what went wrong.
    } finally {
      setExporting(false);
    }
  }

  const tableRows: readonly ChangeRowView[] = rows.map((row, index) => ({
    ...changeViewOf(row),
    revisionNo: row.revisionNo,
    who: authorText(row.by),
    when: formatInstant(row.at, locale),
    key: `${row.revisionNo}-${index}`,
  }));
  const tableColumns = changesColumns(
    {
      revision: t('col.revision'),
      change: t('col.change'),
      item: t('col.item'),
      before: t('col.before'),
      after: t('col.after'),
      who: t('col.who'),
      when: t('col.when'),
    },
    columns,
  );

  const chips = [
    ...(query.revision === null
      ? []
      : [
          {
            key: 'revision',
            label: t('chip.revision', { number: query.revision }),
            removeLabel: t('chip.remove', { name: t('chip.revision', { number: query.revision }) }),
            onRemove: () => list.change({ revision: null }),
          },
        ]),
    ...(query.group === ''
      ? []
      : [
          {
            key: 'group',
            label: t('chip.type', { type: t(`group.${query.group}`) }),
            removeLabel: t('chip.remove', { name: t(`group.${query.group}`) }),
            onRemove: () => list.change({ group: '' }),
          },
        ]),
  ];

  return (
    <SuperList
      heading={{
        embedded: true,
        actions: (
          <Button
            variant="secondary"
            disabled={exporting || rows.length === 0}
            onClick={() => setExportOpen(true)}
          >
            {t('export.button')}
          </Button>
        ),
      }}
      search={{
        label: t('search.label'),
        placeholder: t('search.placeholder'),
        value: list.draft,
        maxLength: 120,
        onChange: list.setDraft,
        onSubmit: (value) => list.change({ q: value.trim() }),
      }}
      filter={{
        label: tl('filter.button'),
        count: chips.length,
        panel: (close) => (
          <ListFilterPanel
            fields={[
              {
                id: 'group',
                label: t('filter.type'),
                options: REVISION_GROUP_NAMES.map((group) => ({
                  value: group,
                  label: t(`group.${group}`),
                })),
              },
            ]}
            values={query.group === '' ? {} : { group: query.group }}
            labels={{
              title: t('filter.title'),
              matchAll: t('filter.match-all'),
              field: t('filter.field'),
              fieldPlaceholder: t('filter.field-placeholder'),
              is: t('filter.is'),
              value: t('filter.value'),
              valuePlaceholder: t('filter.value-placeholder'),
              remove: t('filter.remove'),
              add: t('filter.add'),
              cancel: tl('filter.cancel'),
              apply: tl('filter.apply'),
            }}
            onApply={(values) =>
              list.change({ group: (values['group'] ?? '') as ChangesQuery['group'] })
            }
            close={close}
          />
        ),
      }}
      columns={{
        label: tl('columns.button'),
        panel: (close) => (
          <ListColumnsPanel
            columns={columns}
            optional={CHANGES_OPTIONAL_COLUMNS}
            defaults={CHANGES_OPTIONAL_COLUMNS}
            fixed={[
              { id: 'revision', label: t('col.revision') },
              { id: 'change', label: t('col.change') },
              { id: 'item', label: t('col.item') },
            ]}
            optionalLabel={(column) => t(`col.${column}`)}
            labels={{
              title: tl('columns.title'),
              help: tl('columns.help'),
              always: tl('columns.always'),
              up: (column) => tl('columns.up', { column }),
              down: (column) => tl('columns.down', { column }),
              reset: tl('columns.reset'),
              save: tl('columns.save'),
            }}
            onSave={(chosen) =>
              setColumns(
                chosen.filter((id): id is ChangesOptionalColumn =>
                  (CHANGES_OPTIONAL_COLUMNS as readonly string[]).includes(id),
                ),
              )
            }
            close={close}
          />
        ),
      }}
      chips={{
        chips,
        ...(chips.length > 0 || query.q !== ''
          ? { clearAll: { label: t('clear-all'), onClick: () => list.reset(DEFAULT_CHANGES) } }
          : {}),
        status: t('matching', { count: rows.length, more: next === null ? 'no' : 'yes' }),
      }}
      failure={
        failed
          ? {
              message: t('error.load'),
              retry: { label: t('retry'), onClick: () => void load(null) },
            }
          : null
      }
      firstLoadError={failed && !answered}
      loading={loading}
      status={status}
      loadingLabel={t('loading')}
      slowLabel={tload('slow')}
      ready={answered}
      table={
        <div className="flex flex-col gap-3">
          <SuperTable
            caption={t('changes-caption')}
            rows={tableRows}
            rowId={(row) => row.key}
            rowName={(row) => `${t('revision', { number: row.revisionNo })}: ${row.label}`}
            columns={tableColumns}
            empty={<p className="p-4 text-sm text-fg-muted">{t('changes-empty')}</p>}
            skeletonRows={status.skeleton ? listSkeletonRowCount(CHANGE_PAGE) : undefined}
            minWidthClass="lg:min-w-180"
          />
          {next === null ? null : (
            <div>
              <Button variant="secondary" loading={loading} onClick={() => void load(next)}>
                {t('load-more-changes')}
              </Button>
            </div>
          )}
        </div>
      }
      pagination={null}
      dialogs={
        <ExportDialog
          open={exportOpen}
          onClose={() => setExportOpen(false)}
          busy={exporting}
          labels={{
            title: t('export.title'),
            body: t('export.body'),
            legend: tl('bulk.dialog.legend'),
            csv: tl('bulk.dialog.csv'),
            csvHelp: tl('bulk.dialog.csv-help'),
            xlsx: tl('bulk.dialog.xlsx'),
            xlsxHelp: tl('bulk.dialog.xlsx-help'),
            confirm: tl('bulk.dialog.confirm'),
            cancel: tl('bulk.dialog.cancel'),
          }}
          onConfirm={(format) => {
            setExportOpen(false);
            void exportFile(format);
          }}
        />
      }
    />
  );
}
