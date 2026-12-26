'use client';

import {
  Badge,
  Banner,
  Button,
  Dialog,
  Select,
  toast,
  type BadgeTone,
  type MenuItem,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import { callApi } from '../../../api/client.ts';
import { longDay } from '../../../dashboard/kpi-format.ts';
import type { AdminOrderPage } from '../../../orders/types.ts';
import { midSentence } from '../../../shared/intl.ts';
import { PagedSuperList } from '../../../shared/paged-list/paged-super-list.tsx';
import type {
  ListPagingMode,
  PagedFilterField,
  PagedListConfig,
  PagedSelection,
} from '../../../shared/paged-list/types.ts';
import { formatMinor } from '../../../shipping/money.ts';
import { signedMinor } from '../report/report-format.ts';
import {
  API_INVOICES,
  CHARGE_KINDS,
  DECISIONS,
  LINES_SAVED_KEY,
  LINE_TABS,
  OTHER_KINDS,
  SEARCH_MAX,
  SKIPPED_CODES,
  actionsOf,
  canResetKind,
  canSetKind,
  estimateMissing,
  lineDifference,
  problemOf,
  type DecisionAnswer,
  type InvoiceDetail,
  type InvoiceLine,
  type LineAction,
} from './invoice-types.ts';

const DECISION_TONE: Readonly<Record<'accepted' | 'disputed' | 'closed', BadgeTone>> = {
  accepted: 'success',
  disputed: 'attention',
  closed: 'neutral',
};

type BulkAction = Extract<LineAction, 'accept' | 'dispute' | 'undo' | 'close'>;

/** What a dialog of the lines asks: a decision to confirm, a type to choose, or what was left. */
type Ask =
  | {
      readonly kind: 'confirm';
      readonly action: BulkAction;
      readonly selection: PagedSelection;
      readonly count: number | null;
    }
  | { readonly kind: 'set-kind'; readonly line: InvoiceLine }
  | { readonly kind: 'skipped'; readonly answer: DecisionAnswer }
  | null;

/**
 * The lines of one courier invoice as a super list: Problems first, then one tab for each result.
 * Accept, Dispute and Undo sit in the Decision column; the same actions run on ticked lines or on
 * everything that matches, and the lines an action did not fit are told by reason. After Confirm
 * only a disputed line can still be settled (accepted, or closed without paying).
 */
export function InvoiceLines({
  invoice,
  paging,
  accountId,
  marketId,
  csrfToken,
  canManage,
  canOpenOrders,
  refreshKey,
  loadCounts,
  onChanged,
}: {
  readonly invoice: InvoiceDetail;
  readonly paging: ListPagingMode;
  readonly accountId: string;
  readonly marketId: string;
  readonly csrfToken: string;
  readonly canManage: boolean;
  /** `ordering.order.view`: the delivery's order opens from its line. */
  readonly canOpenOrders: boolean;
  readonly refreshKey: number;
  /** Reads the invoice's header again and answers the count of each tab. */
  readonly loadCounts: () => Promise<Readonly<Record<string, number>> | null>;
  /** A line changed, or the invoice did elsewhere: everything on the page is read again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('delivery-costs.invoices.lines');
  const te = useTranslations('delivery-costs.invoices.error');
  const locale = useLocale();
  const router = useRouter();
  const { id: invoiceId, currency, status } = invoice;
  const endpoint = `${API_INVOICES}/${encodeURIComponent(invoiceId)}/lines`;
  const [ask, setAsk] = useState<Ask>(null);
  const [kind, setKind] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);

  const nameOf = useCallback(
    (line: InvoiceLine) =>
      line.sellerOrderReference ??
      line.courierReference ??
      line.orderReference ??
      t('row', { row: line.rowNumber }),
    [t],
  );
  const kindName = useCallback((value: string) => t(`kind.${value}`), [t]);

  const decide = useCallback(
    async (body: Readonly<Record<string, unknown>>) => {
      if (busy.current) return;
      busy.current = true;
      setPending(true);
      const result = await callApi<DecisionAnswer>(
        'POST',
        `shipping/admin/courier-invoices/${encodeURIComponent(invoiceId)}/lines/decisions`,
        body,
        csrfToken,
      );
      busy.current = false;
      setPending(false);
      if (!result.ok) {
        if (result.failure.status === 401) {
          window.location.assign('/session-ended');
          return;
        }
        const problem = problemOf(result.failure);
        toast.error(te(problem === 'reason' ? 'unavailable' : problem));
        setAsk(null);
        if (problem === 'changed') onChanged();
        return;
      }
      const { changedCount, skipped } = result.body;
      if (changedCount > 0) {
        toast.success(t('done', { count: changedCount }), { id: `invoice-lines-${invoiceId}` });
      }
      setAsk(skipped.length === 0 ? null : { kind: 'skipped', answer: result.body });
      onChanged();
    },
    [csrfToken, invoiceId, onChanged, t, te],
  );

  const run = useCallback(
    (action: BulkAction, selection: PagedSelection) => {
      if (selection.kind === 'ids') {
        void decide({ action, ids: selection.ids });
        return;
      }
      const { tab, q, filters } = selection.query;
      void decide({ action, filter: { view: tab, ...(q === '' ? {} : { q }), ...filters } });
    },
    [decide],
  );

  /** Asks first before every matching line changes, and before a dispute is settled for good. */
  const start = useCallback(
    (action: BulkAction, selection: PagedSelection) => {
      if (selection.kind === 'ids' && status === 'open') {
        run(action, selection);
        return;
      }
      const count = selection.kind === 'ids' ? selection.ids.length : selection.total;
      setAsk({ kind: 'confirm', action, selection, count });
    },
    [run, status],
  );

  const openOrder = useCallback(
    async (reference: string) => {
      const result = await callApi<Pick<AdminOrderPage, 'orders'>>(
        'GET',
        `ordering/admin/orders?q=${encodeURIComponent(reference)}&page=1&pageSize=1`,
      );
      const order = result.ok ? result.body.orders[0] : undefined;
      if (order === undefined) toast.error(t('no-order', { reference }));
      else router.push(`/orders/${encodeURIComponent(order.orderId)}`);
    },
    [router, t],
  );

  const columnDefs = useCallback(
    (id: string, header: string): SuperColumn<InvoiceLine> => {
      const NONE = <span className="text-fg-muted">{t('none')}</span>;
      const text = (cell: (line: InvoiceLine) => string | null): SuperColumn<InvoiceLine> => ({
        id,
        header,
        cell: (line) => {
          const value = cell(line);
          return value === null ? NONE : <span className="wrap-anywhere">{value}</span>;
        },
      });
      const estimate = (line: InvoiceLine, value: string | null) =>
        estimateMissing(line) ? (
          <span className="text-fg-muted">{t('unknown')}</span>
        ) : (
          (value ?? NONE)
        );
      switch (id) {
        case 'delivery':
          return {
            id,
            header,
            primary: true,
            headClassName: 'min-w-44',
            cell: (line) => (
              <span className="font-semibold wrap-anywhere" dir="ltr">
                {nameOf(line)}
              </span>
            ),
          };
        case 'problem':
          return {
            id,
            header,
            cell: (line) =>
              line.kind === 'delivery'
                ? t(`result.${line.result}`)
                : t('result-kind', {
                    result: t(`result.${line.result}`),
                    kind: midSentence(kindName(line.kind), locale),
                  }),
          };
        case 'estimate':
          return {
            id,
            header,
            numeric: true,
            cell: (line) =>
              estimate(
                line,
                line.estimateMinor === null
                  ? null
                  : formatMinor(line.estimateMinor, currency, locale),
              ),
          };
        case 'billed':
          return {
            id,
            header,
            numeric: true,
            cell: (line) => formatMinor(line.billedMinor, currency, locale),
          };
        case 'difference':
          return {
            id,
            header,
            numeric: true,
            cell: (line) => {
              const difference = lineDifference(line);
              return estimate(
                line,
                difference === null ? null : signedMinor(difference, currency, locale),
              );
            },
          };
        case 'decision':
          return {
            id,
            header,
            headClassName: 'min-w-48',
            cell: (line) => {
              const actions = canManage ? actionsOf(line, status) : [];
              if (line.decision === null && actions.length === 0) return NONE;
              return (
                <span className="flex flex-wrap items-center gap-2">
                  {line.decision === null ? null : (
                    <Badge tone={DECISION_TONE[line.decision]}>
                      {t(`decision.${line.decision}`)}
                    </Badge>
                  )}
                  {actions.map((action) =>
                    action === 'set-kind' ? null : (
                      <Button
                        key={action}
                        variant={action === 'undo' ? 'link' : 'secondary'}
                        size="sm"
                        aria-label={t('act-on', { action: t(`act.${action}`), name: nameOf(line) })}
                        onClick={() => start(action, { kind: 'ids', ids: [line.id] })}
                      >
                        {t(`act.${action}`)}
                      </Button>
                    ),
                  )}
                </span>
              );
            },
          };
        case 'charge':
          return text((line) =>
            line.fileKind === null
              ? kindName(line.kind)
              : t('kind-was', { kind: kindName(line.kind), was: kindName(line.fileKind) }),
          );
        case 'charged':
          return text((line) => (line.chargedOn === null ? null : longDay(line.chargedOn, locale)));
        case 'gst':
          return {
            id,
            header,
            numeric: true,
            cell: (line) =>
              line.gstMinor === null ? (
                <span className="text-fg-muted">{t('unknown')}</span>
              ) : (
                formatMinor(line.gstMinor, currency, locale)
              ),
          };
        case 'courier-reference':
          return text((line) => line.courierReference);
        case 'order-reference':
          return text((line) => line.orderReference);
        default:
          return { id, header, numeric: true, cell: (line) => String(line.rowNumber) };
      }
    },
    [t, nameOf, kindName, currency, locale, canManage, status, start],
  );

  const rowActions = useCallback(
    (line: InvoiceLine): readonly MenuItem[] => {
      const reference = line.sellerOrderReference;
      return [
        ...(canOpenOrders && reference !== null
          ? [{ id: 'order', label: t('open-order'), onSelect: () => void openOrder(reference) }]
          : []),
        ...(canManage && canSetKind(line, status)
          ? [
              {
                id: 'set-kind',
                label: t('set-kind.menu'),
                onSelect: () => {
                  setKind('');
                  setAsk({ kind: 'set-kind', line });
                },
              },
            ]
          : []),
        ...(canManage && canResetKind(line, status)
          ? [
              {
                id: 'reset-kind',
                label: t('set-kind.reset'),
                onSelect: () => run('undo', { kind: 'ids', ids: [line.id] }),
              },
            ]
          : []),
      ];
    },
    [t, canOpenOrders, canManage, status, openOrder, run],
  );

  const config: PagedListConfig<InvoiceLine> = useMemo(() => {
    const orders = (of: 'row' | 'amount' | 'date') =>
      [t(`sort.${of}.first`), t(`sort.${of}.second`)] as const;
    const bulk: readonly BulkAction[] =
      !canManage || status === 'voided'
        ? []
        : status === 'open'
          ? ['accept', 'dispute', 'undo']
          : ['accept', 'close'];
    return {
      ns: 'delivery-costs.invoices.lines',
      endpoint,
      exportEndpoint: `${endpoint}/export`,
      exportName: 'courier-invoice-lines',
      exportKeepsSort: true,
      exportSelected: true,
      exportColumns: {
        charge: null,
        charged: null,
        gst: null,
        'courier-reference': null,
        'order-reference': null,
        decision: null,
      },
      rowId: (line) => line.id,
      rowName: nameOf,
      tabs: [...LINE_TABS],
      tabParam: 'view',
      search: { max: SEARCH_MAX },
      sorts: [
        { id: 'row', orders: orders('row'), defaultDirection: 'asc' },
        { id: 'billed', orders: orders('amount'), defaultDirection: 'desc' },
        { id: 'estimate', orders: orders('amount'), defaultDirection: 'desc' },
        { id: 'charged', orders: orders('date'), defaultDirection: 'desc' },
      ],
      defaultSort: 'row',
      fixedColumns: ['delivery'],
      optionalColumns: [
        'problem',
        'estimate',
        'billed',
        'difference',
        'decision',
        'charge',
        'charged',
        'gst',
        'courier-reference',
        'order-reference',
        'row',
      ],
      defaultColumns: ['problem', 'estimate', 'billed', 'difference', 'decision'],
      columnDefs,
      rowActions,
      bulk: bulk.map((action) => ({
        id: action,
        label: t(`act.${action}`),
        runSelection: (selection) => start(action, selection),
      })),
      icon: 'search',
      savedKey: LINES_SAVED_KEY,
      savedViews: true,
    };
  }, [t, endpoint, nameOf, columnDefs, rowActions, canManage, status, start]);

  const fields: readonly PagedFilterField[] = useMemo(
    () => [
      {
        id: 'kind',
        label: t('filter.name.kind'),
        options: CHARGE_KINDS.map((value) => ({ value, label: kindName(value) })),
      },
      {
        id: 'decision',
        label: t('filter.name.decision'),
        options: DECISIONS.map((value) => ({
          value,
          label: value === 'none' ? t('decision.none') : t(`decision.${value}`),
        })),
      },
    ],
    [t, kindName],
  );

  const close = () => {
    if (!pending) setAsk(null);
  };
  const dialogs = (
    <>
      {ask?.kind === 'confirm' ? (
        <Dialog
          open
          size="form"
          title={t(`ask.${status === 'confirmed' ? 'settle-' : ''}${ask.action}`, {
            count: ask.count ?? 0,
            known: ask.count === null ? 'no' : 'yes',
          })}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={pending} onClick={close}>
                {t('ask.cancel')}
              </Button>
              <Button loading={pending} onClick={() => run(ask.action, ask.selection)}>
                {t(`act.${ask.action}`)}
              </Button>
            </>
          }
        >
          <p>{t(status === 'confirmed' ? `ask.body-settle-${ask.action}` : 'ask.body')}</p>
        </Dialog>
      ) : null}
      {ask?.kind === 'set-kind' ? (
        <Dialog
          open
          size="form"
          title={t('set-kind.title', { name: nameOf(ask.line) })}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" disabled={pending} onClick={close}>
                {t('ask.cancel')}
              </Button>
              <Button
                loading={pending}
                disabled={kind === ''}
                onClick={() => void decide({ action: 'set-kind', kind, ids: [ask.line.id] })}
              >
                {t('set-kind.save')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-4">
            <p>{t('set-kind.body')}</p>
            <Select
              label={t('col.charge')}
              value={kind}
              placeholder={t('set-kind.choose')}
              options={OTHER_KINDS.map((value) => ({ value, label: kindName(value) }))}
              onChange={(event) => setKind(event.target.value)}
            />
          </div>
        </Dialog>
      ) : null}
      {ask?.kind === 'skipped' ? (
        <Dialog
          open
          size="form"
          title={t('skipped.title', {
            count: ask.answer.skipped.reduce((sum, { count }) => sum + count, 0),
          })}
          onClose={close}
          actions={<Button onClick={close}>{t('skipped.close')}</Button>}
        >
          <div className="flex flex-col gap-3">
            <Banner tone={ask.answer.changedCount > 0 ? 'success' : 'info'}>
              {t('done', { count: ask.answer.changedCount })}
            </Banner>
            <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
              {ask.answer.skipped.map(({ code, count }) => (
                <li key={code}>
                  {t(`skipped.${SKIPPED_CODES.find((known) => known === code) ?? 'other'}`, {
                    count,
                  })}
                </li>
              ))}
            </ul>
          </div>
        </Dialog>
      ) : null}
    </>
  );

  return (
    <PagedSuperList
      config={config}
      paging={paging}
      accountId={accountId}
      marketId={marketId}
      csrfToken={csrfToken}
      fields={fields}
      loadCounts={loadCounts}
      refreshKey={refreshKey}
      dialogs={dialogs}
      embedded
    />
  );
}
