'use client';

import {
  Badge,
  Button,
  CARD_TABLE,
  Dialog,
  LoadError,
  SettingsSection,
  SkeletonRows,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { ChangeLimitDialog } from './change-dialog.tsx';
import { useLimitHistory } from './history-drawer.tsx';
import { PendingLimitDialog } from './pending-dialog.tsx';
import type { Limit, LimitActions, Limits, LimitWords } from './types.ts';
import { useLimitText } from './use-limit-text.ts';

export interface LimitsParts {
  /** The section with its heading. */
  readonly section: ReactNode;
  /** Only the inside of that section, for a page that puts the limits of two modules in one. */
  readonly content: ReactNode;
  /** The dialogs and the history, for outside the form of the page. */
  readonly overlay: ReactNode;
}

/**
 * The dated limits of one module on its settings page (commission, payouts and money settings, PRs 6
 * and 7): what is in force, since when, what comes next, and the dialogs that change it. `section` goes
 * among the sections of the page and `overlay` outside its form, where the dialogs cannot submit it. The
 * server's answer drives the table: it is read again after every change, and a failed read shows an
 * error, never an old or a guessed number.
 */
export function useLimits({
  title,
  description,
  path,
  actions,
  wordsOf,
  canManage,
  csrfToken,
  groups,
}: {
  readonly title: string;
  readonly description: string;
  /** The route of the limits, e.g. `wallet/admin/limits`; a constant. */
  readonly path: string;
  readonly actions: LimitActions;
  readonly wordsOf: (setting: string) => LimitWords;
  readonly canManage: boolean;
  readonly csrfToken: string;
  /** Headings inside a long table; a limit of no group stands under a last one. */
  readonly groups?: readonly { readonly title: string; readonly settings: readonly string[] }[];
}): LimitsParts {
  const t = useTranslations('limits');
  const instant = useInstant();
  const [read, setRead] = useState<Limits | 'loading' | 'failed'>('loading');
  const [open, setOpen] = useState<{
    readonly of: string;
    /** The waiting change that is open; null: the dialog that asks for a new one. */
    readonly changeId: string | null;
  }>();
  // An answer to an older read is dropped, so it never overwrites a newer one.
  const attempt = useRef(0);
  // `keepOnFailure`: a dialog is open over the list, and says itself that the read failed.
  const load = useCallback(
    async (keepOnFailure = false): Promise<boolean> => {
      const mine = ++attempt.current;
      const result = await callApi<Limits>('GET', path);
      if (mine !== attempt.current) return false;
      if (!result.ok && result.failure.status === 401) window.location.assign('/session-ended');
      if (result.ok) setRead(result.body);
      else if (!keepOnFailure) setRead('failed');
      return result.ok;
    },
    [path],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const limits = typeof read === 'string' ? null : read;
  const currency = limits?.currency ?? '';
  const text = useLimitText(currency);
  const history = useLimitHistory({
    path,
    currency,
    unitOf: (setting) => limits?.limits.find((one) => one.setting === setting)?.unit ?? 'count',
    wordsOf,
  });
  const close = () => setOpen(undefined);
  const chosen = limits?.limits.find(({ setting }) => setting === open?.of);
  // After a new read the row may no longer be what the dialog is about: it waits now, started or is gone.
  const moved =
    open !== undefined && limits !== null && (chosen?.pending?.id ?? null) !== open.changeId;
  const shared = {
    currency,
    path,
    csrfToken,
    onClose: close,
    onReload: () => load(true),
    onDone: () => {
      close();
      void load();
    },
  };

  const at = (when: string) => <span className="whitespace-nowrap">{instant(when)}</span>;
  const nextOf = ({ unit, pending }: Limit) => {
    if (pending === null) return <span className="text-fg-muted">{t('none')}</span>;
    const amount = text(pending.amount, unit);
    return (
      <span className="flex flex-col items-start gap-1">
        <span className="tabular-nums">
          {pending.startsAt === null
            ? amount
            : t.rich('next', { amount, when: () => at(pending.startsAt!) })}
        </span>
        {pending.startsAt === null ? <Badge tone="attention">{t('needs-approval')}</Badge> : null}
      </span>
    );
  };

  const groupsOf = (all: readonly Limit[]) => {
    if (groups === undefined) return [{ title: null, limits: all }];
    const grouped = groups.map(({ title: heading, settings }) => ({
      title: heading,
      limits: all.filter(({ setting }) => settings.includes(setting)),
    }));
    const rest = all.filter(({ setting }) =>
      groups.every(({ settings }) => !settings.includes(setting)),
    );
    return [...grouped, { title: t('group-other'), limits: rest }].filter(
      (group) => group.limits.length > 0,
    );
  };
  const rowOf = (limit: Limit) => {
    const words = wordsOf(limit.setting);
    const kind = limit.pending === null ? 'change' : 'pending';
    return (
      <tr key={limit.setting} className={CARD_TABLE.row}>
        <td className={`${CARD_TABLE.cell} max-lg:col-span-2 max-lg:pb-2`}>
          <span className="block font-medium text-fg">{words.name}</span>
          <span className="mt-0.5 block text-fg-muted">{words.help}</span>
        </td>
        <td
          className={`${CARD_TABLE.labelled} tabular-nums lg:whitespace-nowrap`}
          data-label={t('col.now')}
        >
          <bdi className="font-medium">{text(limit.amount, limit.unit)}</bdi>
        </td>
        <td
          // On a card only what is not the default.
          className={`${CARD_TABLE.labelled} ${limit.since === null ? 'max-lg:hidden' : ''}`}
          data-label={t('col.since')}
        >
          <span className={limit.since === null ? 'text-fg-muted' : undefined}>
            {limit.since === null ? t('starting-value') : at(limit.since)}
          </span>
        </td>
        <td
          className={`${CARD_TABLE.labelled} ${limit.pending === null ? 'max-lg:hidden' : ''}`}
          data-label={t('col.next')}
        >
          {nextOf(limit)}
        </td>
        <td className={CARD_TABLE.actions}>
          {kind === 'pending' || canManage ? (
            <Button
              variant="secondary"
              size="sm"
              aria-label={t(`${kind}-of`, { name: words.name })}
              onClick={() => setOpen({ of: limit.setting, changeId: limit.pending?.id ?? null })}
            >
              {t(`${kind}-button`)}
            </Button>
          ) : null}
        </td>
      </tr>
    );
  };

  const head = 'px-4 py-3 text-start font-medium';
  const body = () => {
    if (read === 'loading') {
      return (
        <div className="p-5">
          <SkeletonRows label={t('loading')} />
        </div>
      );
    }
    if (limits === null) {
      return (
        <div className="p-5">
          <LoadError
            className="flex flex-col items-start gap-3"
            message={t('load-failed')}
            retryLabel={t('reload')}
            onRetry={() => {
              setRead('loading');
              void load();
            }}
          />
        </div>
      );
    }
    return (
      <>
        {canManage ? null : (
          <p className="m-0 border-b border-line-row px-5 py-3 text-sm text-fg-muted">
            {t('view-only')}
          </p>
        )}
        <div className="relative overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{title}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {(['setting', 'now', 'since', 'next'] as const).map((column) => (
                  <th key={column} scope="col" className={head}>
                    {t(`col.${column}`)}
                  </th>
                ))}
                <th scope="col" className={CARD_TABLE.actionsHead}>
                  <span className="sr-only">{t('col.actions')}</span>
                </th>
              </tr>
            </thead>
            {groupsOf(limits.limits).map((group) => (
              <tbody key={group.title ?? ''} className={CARD_TABLE.body}>
                {group.title === null ? null : (
                  <tr className="max-lg:block">
                    <th
                      scope="rowgroup"
                      colSpan={5}
                      className="bg-muted px-4 py-2 text-start font-medium text-fg max-lg:block"
                    >
                      {group.title}
                    </th>
                  </tr>
                )}
                {group.limits.map(rowOf)}
              </tbody>
            ))}
          </table>
        </div>
        <div className="border-t border-line-row px-5 py-4">
          <Button variant="secondary" size="sm" onClick={history.show}>
            {t('history.open')}
          </Button>
        </div>
      </>
    );
  };

  const content = body();
  return {
    section: (
      <SettingsSection title={title} description={description}>
        {content}
      </SettingsSection>
    ),
    content,
    overlay: (
      <>
        {open !== undefined && !moved && chosen !== undefined && chosen.pending === null ? (
          <ChangeLimitDialog
            {...shared}
            limit={chosen}
            words={wordsOf(chosen.setting)}
            actionKey={actions.change}
          />
        ) : null}
        {open !== undefined && !moved && chosen !== undefined && chosen.pending !== null ? (
          <PendingLimitDialog
            {...shared}
            key={chosen.pending.id}
            limit={chosen}
            pending={chosen.pending}
            words={wordsOf(chosen.setting)}
            actions={actions}
            canManage={canManage}
          />
        ) : null}
        {moved ? (
          <Dialog
            open
            title={t('moved-title')}
            onClose={close}
            actions={<Button onClick={close}>{t('close')}</Button>}
          >
            <p className="m-0">{t('moved-body')}</p>
          </Dialog>
        ) : null}
        {history.drawer}
      </>
    ),
  };
}
