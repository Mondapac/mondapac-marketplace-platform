'use client';

import { Badge, Button, CARD_TABLE, EmptyState, Menu, PageHeader, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import {
  ArchiveSliderDialog,
  CopyToMarketDialog,
  CreateSliderDialog,
  PauseSliderDialog,
  RenameSliderDialog,
} from './slider-dialogs.tsx';
import {
  LIST_STATS_DAYS,
  clickRate,
  readSliderStats,
  statsSpan,
  type SliderStats,
} from './slider-stats.ts';
import {
  SLIDERS_PATH,
  type SliderGates,
  type SliderList,
  type SliderRow,
  type SliderStatus,
} from './slider-types.ts';

const TONES = {
  draft: 'neutral',
  published: 'success',
  changed: 'success',
  paused: 'attention',
} as const;

export function SliderStatusBadges({
  status,
  submitted,
}: {
  readonly status: SliderStatus;
  readonly submitted: boolean;
}) {
  const t = useTranslations('content.sliders.state');
  return (
    <>
      <Badge tone={TONES[status]}>{t(status === 'changed' ? 'published' : status)}</Badge>
      {status === 'changed' ? <Badge tone="attention">{t('changed')}</Badge> : null}
      {submitted ? <Badge tone="info">{t('submitted')}</Badge> : null}
    </>
  );
}

/**
 * The list's Views and Click rate over the last {@link LIST_STATS_DAYS} UTC days: one read for the
 * whole list (a Market holds at most 100 sliders, the route's cap).
 */
function useListStats(
  rows: readonly SliderRow[],
): ReadonlyMap<string, SliderStats> | 'loading' | 'failed' {
  const ids = rows.map((row) => row.id).join(',');
  const [stats, setStats] = useState<{
    readonly ids: string;
    readonly value: ReadonlyMap<string, SliderStats> | 'failed';
  } | null>(null);
  useEffect(() => {
    let current = true;
    const asked = ids === '' ? [] : ids.split(',');
    void readSliderStats(asked, statsSpan(LIST_STATS_DAYS))
      .catch(() => null)
      .then((answer) => {
        if (current) setStats({ ids, value: answer ?? 'failed' });
      });
    return () => {
      current = false;
    };
  }, [ids]);
  return stats === null || stats.ids !== ids ? 'loading' : stats.value;
}

type Dialogue =
  | { readonly kind: 'create' }
  | {
      readonly kind: 'copy' | 'to-market' | 'rename' | 'pause' | 'resume' | 'archive';
      readonly slider: SliderRow;
    }
  | null;

/**
 * CMS › Sliders: every slider of the Market that is not archived. A plain table for the few a
 * Market starts with; it becomes a super list in phase 3 of the slider design.
 */
export function SlidersList({
  list,
  gates,
  csrfToken,
  zone,
}: {
  readonly list: SliderList;
  readonly gates: SliderGates;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.sliders');
  const locale = useLocale();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialogue>(null);
  const close = () => setDialog(null);
  const done = (text: string) => {
    close();
    toast.success(text);
    router.refresh();
  };
  const rows = list.items;
  const stats = useListStats(rows);
  const numbers = useMemo(() => new Intl.NumberFormat(locale), [locale]);
  const percent = useMemo(
    () => new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }),
    [locale],
  );
  const statText = (id: string, kind: 'views' | 'rate') => {
    if (stats === 'loading') return '…';
    if (stats === 'failed') return t('stats.failed-short');
    const entry = stats.get(id);
    if (kind === 'views') return numbers.format(entry?.impressions ?? 0);
    const rate = entry === undefined ? null : clickRate(entry);
    return rate === null ? '-' : percent.format(rate);
  };
  const full = rows.length >= list.limits.sliders;
  const fullReason = t('list.full', { max: list.limits.sliders });

  const actionsOf = (slider: SliderRow) => {
    const paused = slider.status === 'paused';
    // Buyers may see it: the API wants it paused first.
    const live = slider.publishedVersion !== null && !paused;
    const open = (kind: 'copy' | 'to-market' | 'rename' | 'pause' | 'resume' | 'archive') => () =>
      setDialog({ kind, slider });
    return [
      {
        id: 'edit',
        label: gates.canEdit ? t('list.edit') : t('list.view'),
        onSelect: () => router.push(`${SLIDERS_PATH}/${slider.id}`),
      },
      ...(gates.canEdit
        ? [
            {
              id: 'copy',
              label: t('list.copy'),
              disabled: full,
              ...(full ? { reason: fullReason } : {}),
              onSelect: open('copy'),
            },
            { id: 'rename', label: t('list.rename'), onSelect: open('rename') },
          ]
        : []),
      { id: 'to-market', label: t('list.to-market'), onSelect: open('to-market') },
      ...(live && gates.canPause
        ? [{ id: 'pause', label: t('pause.open'), onSelect: open('pause') }]
        : []),
      ...(paused && gates.canPublish
        ? [{ id: 'resume', label: t('resume.open'), onSelect: open('resume') }]
        : []),
      ...(gates.canEdit
        ? [
            {
              id: 'archive',
              label: t('list.archive'),
              tone: 'critical' as const,
              disabled: live,
              ...(live ? { reason: t('archive.pause-first') } : {}),
              onSelect: open('archive'),
            },
          ]
        : []),
    ];
  };
  const newButton = gates.canEdit ? (
    <Button
      softDisabled={full}
      aria-describedby={full ? 'sliders-full' : undefined}
      onClick={() => {
        if (!full) setDialog({ kind: 'create' });
      }}
    >
      {t('list.new')}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} actions={rows.length === 0 ? null : newButton} />
      {full ? (
        <p id="sliders-full" className="m-0 text-sm text-fg-muted">
          {fullReason}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState
          icon="image"
          title={t('list.empty')}
          body={t('list.empty-body')}
          action={newButton}
        />
      ) : (
        <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {(['name', 'view', 'slides', 'status', 'changed', 'views', 'rate'] as const).map(
                  (column) => (
                    <th key={column} scope="col" className="px-4 py-3 text-start font-medium">
                      {t(`list.col.${column}`)}
                    </th>
                  ),
                )}
                <th scope="col" className={CARD_TABLE.actionsHead}>
                  {t('list.col.actions')}
                </th>
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {rows.map((slider) => (
                <tr key={slider.id} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <Link
                      className="font-medium break-words text-link underline"
                      href={`${SLIDERS_PATH}/${slider.id}`}
                    >
                      {slider.name}
                    </Link>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.view')}>
                    {t(`view.${slider.view}`)}
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.slides')}>
                    {t('list.live', slider.slides)}
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.status')}>
                    <span className="flex flex-wrap gap-1.5">
                      <SliderStatusBadges status={slider.status} submitted={slider.submitted} />
                      {slider.warnings > 0 ? (
                        <Badge tone="attention">
                          {t('list.attention', { count: slider.warnings })}
                        </Badge>
                      ) : null}
                    </span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.changed')}>
                    <span>
                      {[
                        shortInstantInZone(slider.updatedAt, locale, zone, true),
                        slider.updatedBy.displayName,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                    </span>
                  </td>
                  {(['views', 'rate'] as const).map((column) => (
                    <td
                      key={column}
                      className={`${CARD_TABLE.labelled} tabular-nums`}
                      data-label={t(`list.col.${column}`)}
                    >
                      {statText(slider.id, column)}
                    </td>
                  ))}
                  <td className={CARD_TABLE.actions}>
                    <Menu
                      label={t('list.actions-for', { name: slider.name })}
                      items={actionsOf(slider)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog?.kind === 'create' || dialog?.kind === 'copy' ? (
        <CreateSliderDialog
          source={dialog.kind === 'copy' ? dialog.slider : undefined}
          sliders={rows}
          csrfToken={csrfToken}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === 'to-market' ? (
        <CopyToMarketDialog slider={dialog.slider} onClose={close} />
      ) : null}
      {dialog?.kind === 'rename' ? (
        <RenameSliderDialog
          slider={dialog.slider}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => done(t('rename.done'))}
        />
      ) : null}
      {dialog?.kind === 'pause' || dialog?.kind === 'resume' ? (
        <PauseSliderDialog
          slider={dialog.slider}
          resume={dialog.kind === 'resume'}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => done(t(`${dialog.kind}.done`))}
        />
      ) : null}
      {dialog?.kind === 'archive' ? (
        <ArchiveSliderDialog
          slider={dialog.slider}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => done(t('archive.done'))}
        />
      ) : null}
    </div>
  );
}
