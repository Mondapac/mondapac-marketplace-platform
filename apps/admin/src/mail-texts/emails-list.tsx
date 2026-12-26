'use client';

import { Badge, type MenuItem, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { languageName, listText } from '../shared/intl.ts';
import { PagedSuperList, pagedQueryString } from '../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
  PagedQuery,
  PagedSelection,
} from '../shared/paged-list/types.ts';
import { useDateFilter } from '../shared/paged-list/use-date-filter.ts';
import {
  canReset,
  canTest,
  EMAIL_RECIPIENTS,
  EMAIL_TOPICS,
  EMAIL_VIEWS,
  EMAILS_PATH,
  EMAILS_SAVED_KEY,
  readSelection,
  type EmailRow,
  type EmailsAnswer,
} from './types.ts';

export interface EmailTask {
  readonly kind: 'test' | 'reset';
  /** One row of the page, or how to read the chosen ones. */
  readonly rows: readonly EmailRow[] | (() => Promise<readonly EmailRow[] | null>);
}

const LIST_QUERY: Pick<PagedListConfig<EmailRow>, 'tabs' | 'tabParam' | 'search'> = {
  tabs: EMAIL_VIEWS,
  tabParam: 'view',
  search: { max: 120 },
};

const bdi = (words: ReactNode) => <bdi>{words}</bdi>;

const COLUMNS = ['recipient', 'topic', 'subject', 'text', 'attention', 'changed'] as const;

function Lines({ first, second }: { readonly first: ReactNode; readonly second: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col items-start gap-0.5">
      {first}
      <span className="text-sm text-fg-muted wrap-anywhere">{second}</span>
    </span>
  );
}

/** The subject as it is written, with `{orderNumber}` as "order number" in square brackets. */
function Subject({ text }: { readonly text: string }) {
  return (
    <bdi className="wrap-anywhere">
      {text.split(/(\{\w+\})/u).map((piece, at) =>
        at % 2 === 0 ? (
          piece
        ) : (
          <span key={at} className="text-fg-muted">
            [{piece.slice(1, -1).replace(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`)}]
          </span>
        ),
      )}
    </bdi>
  );
}

function TextState({ row }: { readonly row: EmailRow }) {
  const t = useTranslations('emails.list');
  if (row.editability === 'not-yet') return <Badge tone="neutral">{t('text.soon')}</Badge>;
  const badges = (
    <span className="flex flex-wrap gap-1.5">
      <Badge tone={row.isEdited ? 'info' : 'neutral'}>
        {t(row.isEdited ? 'text.edited' : 'text.default')}
      </Badge>
      {row.hasDraft ? <Badge tone="attention">{t('text.draft')}</Badge> : null}
    </span>
  );
  if (row.editability === 'editable') return badges;
  const isAdminSecurity = row.recipient === 'admin' && row.topic === 'security';
  return (
    <Lines
      first={badges}
      second={t(isAdminSecurity ? 'text.view-only-admin' : 'text.view-only-locked')}
    />
  );
}

function Attention({ row }: { readonly row: EmailRow }) {
  const t = useTranslations('emails.list');
  const locale = useLocale();
  const isUnknown = row.outdatedLanguages === null;
  if (row.attention.length === 0 && !isUnknown) return <span className="text-fg-muted">—</span>;
  const languages = (row.outdatedLanguages ?? []).map((code) => languageName(code, locale));
  return (
    <span className="flex min-w-0 flex-col items-start gap-1">
      {row.attention.map((reason) => (
        <span key={reason} className="flex min-w-0 flex-col items-start gap-0.5">
          <Badge tone={reason === 'misfit' ? 'critical' : 'attention'}>
            {t(`attention.${reason}`)}
          </Badge>
          {reason === 'translation-outdated' ? (
            <span className="text-sm text-fg-muted">{listText(languages, locale)}</span>
          ) : null}
        </span>
      ))}
      {isUnknown ? <span className="text-sm text-fg-muted">{t('attention.unknown')}</span> : null}
    </span>
  );
}

/**
 * Every email the platform sends, as a super list: a view per kind of reader, the edited ones and those that
 * need somebody, with counts; search, filters, sort, columns, saved filters, export, and the test and the
 * reset of the chosen rows. The page owns the dialogs.
 */
export function EmailsList({
  paging,
  accountId,
  marketId,
  zone,
  csrfToken,
  canEdit,
  onTask,
  onAnswer,
  refreshKey,
  heading,
  dialogs,
}: {
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  /** The IANA zone of the times and of the date filter (ADR-0005). */
  readonly zone: string;
  readonly csrfToken: string;
  readonly canEdit: boolean;
  readonly onTask: (task: EmailTask) => void;
  readonly onAnswer: (answer: EmailsAnswer) => void;
  readonly refreshKey: number;
  readonly heading: ReactNode;
  readonly dialogs: ReactNode;
}) {
  const t = useTranslations('emails.list');
  const locale = useLocale();
  const [editors, setEditors] = useState<EmailsAnswer['editors']>([]);

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<EmailRow> => {
      switch (id) {
        case 'name':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-56',
            cell: (row) => (
              <Lines
                first={<bdi className="font-semibold wrap-anywhere">{row.name}</bdi>}
                second={t.rich('sent', { when: row.sentWhen, name: bdi })}
              />
            ),
          };
        case 'recipient':
          return { id, header, cell: (row) => t(`recipient.${row.recipient}`) };
        case 'topic':
          return { id, header, cell: (row) => t(`topic.${row.topic}`) };
        case 'subject':
          return {
            id,
            header,
            headClassName: 'min-w-48',
            cell: (row) =>
              row.subject === null ? (
                <span className="text-fg-muted">—</span>
              ) : (
                <Subject text={row.subject} />
              ),
          };
        case 'text':
          return { id, header, cell: (row) => <TextState row={row} /> };
        case 'attention':
          return { id, header, cell: (row) => <Attention row={row} /> };
        default:
          return {
            id,
            header,
            cell: (row) =>
              row.changedAt === null ? (
                <span className="text-fg-muted">—</span>
              ) : (
                <Lines
                  first={shortInstantInZone(row.changedAt, locale, zone)}
                  second={row.changedByName === null ? null : <bdi>{row.changedByName}</bdi>}
                />
              ),
          };
      }
    },
    [t, locale, zone],
  );

  const changed = useDateFilter({
    id: 'changed',
    label: t('filter.name.changed'),
    range: { from: 'changedFrom', to: 'changedTo' },
    zone,
  });
  const { field: changedField, dateRange } = changed;
  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'recipient',
        label: t('filter.name.recipient'),
        options: EMAIL_RECIPIENTS.map((value) => ({ value, label: t(`recipient.${value}`) })),
      },
      {
        id: 'topic',
        label: t('filter.name.topic'),
        options: EMAIL_TOPICS.map((value) => ({ value, label: t(`topic.${value}`) })),
      },
      {
        id: 'text',
        label: t('filter.name.text'),
        options: (['default', 'edited', 'draft'] as const).map((value) => ({
          value,
          label: t(`text.${value}`),
        })),
      },
      {
        id: 'translation',
        label: t('filter.name.translation'),
        options: (['up-to-date', 'out-of-date', 'not-translated'] as const).map((value) => ({
          value,
          label: t(`filter.translation.${value}`),
        })),
      },
      {
        id: 'editor',
        label: t('filter.name.editor'),
        options: editors.map(({ id, name }) => ({ value: id, label: name })),
      },
      changedField,
    ],
    [t, editors, changedField],
  );

  const queryString = useCallback(
    (query: PagedQuery) =>
      pagedQueryString(LIST_QUERY, query, 'pages', { fields, resolve: dateRange }),
    [fields, dateRange],
  );

  const config: PagedListConfig<EmailRow> = useMemo(() => {
    const rowActions = (row: EmailRow): readonly MenuItem[] =>
      !canEdit
        ? []
        : [
            ...(canTest(row)
              ? [
                  {
                    id: 'test',
                    label: t('actions.test'),
                    onSelect: () => onTask({ kind: 'test', rows: [row] }),
                  },
                ]
              : []),
            ...(canReset(row)
              ? [
                  {
                    id: 'reset',
                    label: t('actions.reset'),
                    tone: 'critical' as const,
                    onSelect: () => onTask({ kind: 'reset', rows: [row] }),
                  },
                ]
              : []),
          ];
    const bulk = (kind: EmailTask['kind']) => ({
      id: kind,
      label: t(`bulk.${kind}`),
      runSelection: (selection: PagedSelection) =>
        onTask({ kind, rows: () => readSelection(selection, queryString) }),
    });
    const ordered = (id: 'recipient' | 'name' | 'topic' | 'subject' | 'changed') => ({
      id,
      orders: [t(`sort.${id}.first`), t(`sort.${id}.second`)] as const,
      defaultDirection: id === 'changed' ? ('desc' as const) : ('asc' as const),
    });
    return {
      ...LIST_QUERY,
      ns: 'emails.list',
      endpoint: EMAILS_PATH,
      exportEndpoint: `${EMAILS_PATH}/export`,
      exportName: 'emails',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: Object.fromEntries(COLUMNS.map((id) => [id, null])),
      rowId: (row) => row.id,
      // Two states of an email share its name.
      rowName: ({ name, state, sentWhen }) =>
        state === null ? name : t('named-state', { name, when: sentWhen }),
      sorts: (['recipient', 'name', 'topic', 'subject', 'changed'] as const).map(ordered),
      defaultSort: 'recipient',
      fixedColumns: ['name'],
      optionalColumns: COLUMNS,
      defaultColumns: COLUMNS,
      columnDefs,
      rowActions,
      hideEmptyActions: true,
      bulk: canEdit ? [bulk('test'), bulk('reset')] : [],
      bulkInBar: true,
      icon: 'search',
      savedKey: EMAILS_SAVED_KEY,
      savedViews: true,
    };
  }, [t, canEdit, onTask, queryString, columnDefs]);

  // The counts follow the filters, not the view, the search or the page.
  const loadCounts = useCallback(
    async (filters: Readonly<Record<string, string>>) => {
      const { changed: preset, ...rest } = filters;
      const params = new URLSearchParams(rest);
      const range = preset === undefined ? null : dateRange(preset);
      if (range !== null) {
        params.set('changedFrom', range.from);
        params.set('changedTo', range.to);
      }
      const text = params.toString();
      const result = await callApi<{ readonly counts: Readonly<Record<string, number>> }>(
        'GET',
        `${EMAILS_PATH}/counts${text === '' ? '' : `?${text}`}`,
      );
      return result.ok ? result.body.counts : null;
    },
    [dateRange],
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      fields={fields}
      dateRange={dateRange}
      loadCounts={loadCounts}
      csrfToken={csrfToken}
      refreshKey={refreshKey}
      onAnswer={(answer) => {
        const read = answer as EmailsAnswer;
        setEditors(read.editors);
        onAnswer(read);
      }}
      heading={heading}
      dialogs={dialogs}
    />
  );
}
