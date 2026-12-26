'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  CARD_TABLE,
  ConfirmAction,
  EmptyState,
  IconButton,
  LinkButton,
  PageHeader,
  Switch,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { dayInZone } from '../shared/format.ts';
import { OccasionDialog, occasionFailure } from './occasion-dialog.tsx';
import {
  MAX_YEAR,
  MIN_YEAR,
  calendarHref,
  occasionItemPath,
  occasionsHref,
  occasionsPath,
  type MarketOccasions,
  type OccasionRow,
} from './types.ts';

type Failure = ReturnType<typeof occasionFailure>;

/**
 * The occasions of the Market: an admin adds, changes and hides them. A campaign keeps its occasion,
 * dates and state whatever happens here, so only an occasion no campaign has can be removed.
 */
export function OccasionsPage({
  year,
  initial,
  manager,
  csrfToken,
}: {
  readonly year: number;
  readonly initial: MarketOccasions;
  /** Holds `marketing.campaign.manage`. */
  readonly manager: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('campaigns');
  const to = useTranslations('campaigns.occasions');
  const locale = useLocale();
  const [occasions, setOccasions] = useState(initial.occasions);
  const [stale, setStale] = useState(false);
  const [editing, setEditing] = useState<OccasionRow | 'new' | null>(null);
  const [removing, setRemoving] = useState<OccasionRow | null>(null);
  /** The switch being saved: it already shows what was asked. */
  const [switching, setSwitching] = useState<string | null>(null);
  const [removeFailed, setRemoveFailed] = useState<Failure | null>(null);
  const [removePending, setRemovePending] = useState(false);
  const busy = useRef(false);
  const list = useRef<HTMLDivElement>(null);
  /** The row whose occasion was removed: the focus goes to the one now in its place. */
  const [removedAt, setRemovedAt] = useState<number | null>(null);
  useEffect(() => {
    if (removedAt === null) return;
    const rows = list.current?.querySelectorAll<HTMLElement>('[data-edit]') ?? [];
    rows[Math.min(removedAt, rows.length - 1)]?.focus();
    setRemovedAt(null);
  }, [removedAt]);

  const refresh = async () => {
    const result = await callApi<MarketOccasions>('GET', occasionsPath(year));
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setStale(!result.ok);
    if (result.ok) setOccasions(result.body.occasions);
  };
  /** Null once it is done; the list is read again also after a refusal that says it is old. */
  const command = async (
    send: () => ReturnType<typeof callApi<unknown>>,
  ): Promise<Failure | null> => {
    const result = await send();
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return 'generic';
    }
    const why = result.ok ? null : occasionFailure(result.failure);
    if (why === null || why === 'changed' || why === 'in-use') await refresh();
    return why;
  };

  async function show(one: OccasionRow, shown: boolean) {
    if (busy.current) return;
    busy.current = true;
    setSwitching(one.key);
    const { name, when, categories, leadWeeks, suggestedText, version } = one;
    const terms = { name, when, categories, leadWeeks, suggestedText, shown };
    const why = await command(() =>
      callApi(
        'PATCH',
        occasionItemPath(one.key),
        { ...terms, expectedVersion: version },
        csrfToken,
      ),
    );
    busy.current = false;
    setSwitching(null);
    if (why === null) toast.success(to(shown ? 'done.shown' : 'done.hidden', { name }));
    else toast.error(to(`error.${why}`));
  }

  async function remove(one: OccasionRow) {
    if (busy.current) return;
    busy.current = true;
    const at = occasions.indexOf(one);
    setRemoveFailed(null);
    setRemovePending(true);
    const why = await command(() =>
      callApi(
        'DELETE',
        `${occasionItemPath(one.key)}?expectedVersion=${one.version}`,
        undefined,
        csrfToken,
      ),
    );
    busy.current = false;
    setRemovePending(false);
    setRemoveFailed(why);
    if (why !== null) return;
    setRemoving(null);
    setRemovedAt(at);
    toast.success(to('done.removed', { name: one.name }));
  }
  /** A plain day in words: read at noon UTC, so no zone moves it. */
  const day = (plain: string) => dayInZone(`${plain}T12:00:00Z`, locale, 'UTC');
  const dates = ({ startsOn, endsOn }: OccasionRow) =>
    startsOn === null || endsOn === null ? (
      <Badge tone="attention">{t('calendar.unconfirmed')}</Badge>
    ) : startsOn === endsOn ? (
      day(startsOn)
    ) : (
      t('runs', { from: day(startsOn), to: day(endsOn) })
    );
  const columns = [
    to('column.occasion'),
    to('column.dates', { year }),
    to('column.campaigns'),
    to('column.shown'),
  ] as const;

  return (
    <div ref={list} className="flex flex-col gap-4">
      <BackLink href={calendarHref(year)} label={to('back')} />
      <PageHeader
        title={to('title')}
        actions={
          <>
            {year > MIN_YEAR ? (
              <LinkButton variant="secondary" href={occasionsHref(year - 1)}>
                {String(year - 1)}
              </LinkButton>
            ) : null}
            {year < MAX_YEAR ? (
              <LinkButton variant="secondary" href={occasionsHref(year + 1)}>
                {String(year + 1)}
              </LinkButton>
            ) : null}
            {manager ? <Button onClick={() => setEditing('new')}>{to('add')}</Button> : null}
          </>
        }
      />
      {stale ? <Banner tone="attention">{t('calendar.stale')}</Banner> : null}

      <Card title={to('list')}>
        {occasions.length === 0 ? (
          <EmptyState size="compact" icon="tag" title={to('empty')} />
        ) : (
          <>
            <div className="overflow-x-auto max-lg:-mx-1 max-lg:px-1">
              <table className={CARD_TABLE.table}>
                <caption className="sr-only">{to('list')}</caption>
                <thead className={CARD_TABLE.head}>
                  <tr>
                    {columns.map((label) => (
                      <th key={label} scope="col" className="px-4 py-3 text-start font-medium">
                        {label}
                      </th>
                    ))}
                    {manager ? (
                      <th scope="col" className="px-4 py-3">
                        <span className="sr-only">{to('column.actions')}</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className={CARD_TABLE.body}>
                  {occasions.map((one) => {
                    const shown = switching === one.key ? !one.shown : one.shown;
                    return (
                      <tr key={one.key} className={CARD_TABLE.row}>
                        <th scope="row" className={`${CARD_TABLE.cell} text-start font-semibold`}>
                          <span className="wrap-anywhere">
                            <bdi>{one.name}</bdi>
                          </span>
                          <span className="block font-normal wrap-anywhere text-fg-muted">
                            {one.when}
                          </span>
                        </th>
                        <td data-label={columns[1]} className={CARD_TABLE.labelled}>
                          <span>{dates(one)}</span>
                        </td>
                        <td data-label={columns[2]} className={CARD_TABLE.labelled}>
                          <span className="tabular-nums">{one.campaigns}</span>
                        </td>
                        <td data-label={columns[3]} className={CARD_TABLE.labelled}>
                          <Switch
                            checked={shown}
                            disabled={!manager}
                            // Not `disabled` while one is saved: that would drop the keyboard focus.
                            aria-disabled={switching !== null || undefined}
                            aria-busy={switching === one.key || undefined}
                            className={
                              switching === null ? undefined : 'cursor-progress opacity-50'
                            }
                            aria-label={to('switch', { name: one.name })}
                            onCheckedChange={(next) => void show(one, next)}
                          />
                        </td>
                        {manager ? (
                          <td className={`${CARD_TABLE.corner} text-end`}>
                            <span className="inline-flex gap-1">
                              <IconButton
                                icon="pencil"
                                data-edit
                                label={to('edit', { name: one.name })}
                                onClick={() => setEditing(one)}
                              />
                              <IconButton
                                icon="trash"
                                // One that campaigns have is hidden with its switch instead.
                                disabled={one.campaigns > 0}
                                label={to(one.campaigns > 0 ? 'remove.used' : 'remove.open', {
                                  name: one.name,
                                })}
                                onClick={() => {
                                  setRemoveFailed(null);
                                  setRemoving(one);
                                }}
                              />
                            </span>
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-sm text-fg-muted">{to(manager ? 'used-help' : 'read-only')}</p>
          </>
        )}
      </Card>

      {editing === null ? null : (
        <OccasionDialog
          saved={editing === 'new' ? null : editing}
          year={year}
          csrfToken={csrfToken}
          onClose={() => setEditing(null)}
          onDone={(name) => {
            toast.success(to(editing === 'new' ? 'done.added' : 'done.saved', { name }));
            setEditing(null);
            void refresh();
          }}
          onStale={() => void refresh()}
        />
      )}
      {removing === null ? null : (
        <ConfirmAction
          open
          level={2}
          title={to('remove.title', { name: removing.name })}
          body={to('remove.body')}
          rowName={removing.name}
          confirmLabel={to('remove.action')}
          cancelLabel={t('dialog.cancel')}
          pending={removePending}
          error={removeFailed === null ? null : to(`error.${removeFailed}`)}
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
        />
      )}
    </div>
  );
}
