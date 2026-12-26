'use client';

import { Badge, Button, IconButton, Menu, Switch } from '@mondapac/ui';
import { ModuleGlyph } from '@mondapac/ui/module-glyphs';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import { numberFormat } from '../../shared/intl.ts';
import { SLIDERS_PATH } from '../sliders/slider-types.ts';
import { ShowcaseStatusBadge } from '../showcases/showcase-labels.tsx';
import { showcasePath } from '../showcases/showcase-types.ts';
import { isEditableModule } from './module-schema.ts';
import { useModuleStats } from './module-stats.ts';
import { rowText } from './module-summary.ts';
import type { Placement } from './page-types.ts';
import type { ShowcaseRowInfo } from './showcase-info.ts';
import type { SliderRowInfo } from './slider-info.ts';
import { SliderStatusBadge, useSliderFacts } from './slider-labels.tsx';

/**
 * One module of a slot: the glyph and label of its type, under them its own words, then (with the edit key) move
 * up and down, the show/hide switch, Edit and More (Remove). Every action writes the draft.
 */
export function ModuleRow({
  placement,
  index,
  count,
  min,
  editable,
  busy,
  onMove,
  onToggle,
  onEdit,
  onRemove,
  onConvert,
  onMoveTo,
  sortable,
  showcase,
  slider,
  onSite = false,
  open = false,
}: {
  readonly placement: Placement;
  readonly index: number;
  readonly count: number;
  /** The slot's minimum: Remove is off when the slot is at it. */
  readonly min: number;
  /** False: the page is read-only and the row has no controls. */
  readonly editable: boolean;
  /** A change is being saved: the controls wait. */
  readonly busy: boolean;
  readonly onMove: (by: -1 | 1) => void;
  readonly onToggle: () => void;
  readonly onEdit: () => void;
  readonly onRemove: () => void;
  /** Set when the module can become a showcase (a shelf) or a slider (a Tiles row). */
  readonly onConvert?: (() => void) | undefined;
  /** In a section: opens the Move to dialog (every move drag does is also here). */
  readonly onMoveTo?: (() => void) | undefined;
  /** In a section: the row is a sortable item; its element, style and grip. */
  readonly sortable?:
    | {
        readonly setNodeRef: (node: HTMLElement | null) => void;
        readonly style: CSSProperties;
        readonly dragging: boolean;
        readonly handle: ReactNode;
      }
    | undefined;
  /** This row's form is open in the panel: the row is outlined behind it. */
  readonly open?: boolean;
  /** What is known of the showcase this row holds: its name, state and why it is not shown. */
  readonly showcase?: ShowcaseRowInfo | undefined;
  /** The same for a slider. */
  readonly slider?: SliderRowInfo | undefined;
  /** Buyers have this module on the page now: switched off, it stays until the page is published. */
  readonly onSite?: boolean;
}) {
  const t = useTranslations('content.pages.editor');
  const router = useRouter();
  const names = useTranslations('content.pages.editor.module');
  const name = names.has(placement.module) ? names(placement.module) : placement.module;
  const say = (key: string, values?: Record<string, string | number>): string =>
    t.has(key) ? t(key, values) : key.replace(/^source-name-/u, '');
  const { title, standIn, detail } = rowText(
    placement,
    name,
    say,
    (showcase ?? slider)?.name ?? undefined,
  );
  const sliderFacts = useSliderFacts();
  const isSlider = placement.module === 'slider';
  const canEditModule = isEditableModule(placement.module);
  const stats = useModuleStats(placement.id);
  const numbers = numberFormat(useLocale());
  return (
    <li
      ref={sortable?.setNodeRef}
      style={sortable?.style}
      data-placement={placement.id}
      data-open={open || undefined}
      className={`${sortable?.dragging === true ? 'opacity-60 ' : ''}flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border bg-surface p-3 max-sm:gap-x-1 max-sm:p-2 ${
        open ? 'border-accent ring-2 ring-accent' : 'border-line'
      } ${placement.enabled ? '' : 'bg-muted/60'}`}
    >
      {/* The grip stays beside the name in a narrow column too: they wrap as one. */}
      <div className="flex min-w-0 flex-1 basis-48 items-center gap-3 max-sm:gap-2">
        {editable && sortable !== undefined ? sortable.handle : null}
        <ModuleGlyph module={placement.module} />
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <span className="break-words rounded-sm bg-muted px-1.5 py-0.5 text-fg">{name}</span>
            {placement.enabled ? null : (
              <span className="rounded-full border border-dashed border-line-control px-2 text-fg-muted">
                {t(isSlider && onSite ? 'slider-row.hidden-later' : 'hidden')}
              </span>
            )}
            {showcase?.status == null ? null : <ShowcaseStatusBadge status={showcase.status} />}
            {slider?.status == null ? null : <SliderStatusBadge status={slider.status} />}
          </p>
          {title === '' ? null : (
            <p
              className={`mt-0.5 break-words ${standIn ? 'text-sm text-fg-muted' : 'font-semibold text-fg'}`}
            >
              <bdi>{title}</bdi>
            </p>
          )}
          {detail === '' ? null : <p className="break-words text-sm text-fg-muted">{detail}</p>}
          {showcase === undefined ? null : showcase.reason !== null ? (
            // The reason wraps in a narrow row instead of running out of it.
            <p className="m-0 [&>span]:whitespace-normal">
              <Badge tone="attention">{t(`showcase-row.not-shown.${showcase.reason}`)}</Badge>
            </p>
          ) : showcase.count === null ? null : (
            <p className="break-words text-sm text-fg-muted">
              {t(showcase.fallback ? 'showcase-row.fallback' : 'showcase-row.shows', {
                count: showcase.count,
              })}
            </p>
          )}
          {slider === undefined ? null : (
            <>
              {slider.slides === null ? null : (
                <p className="break-words text-sm text-fg-muted">{sliderFacts(slider)}</p>
              )}
              {slider.reason === null ? null : (
                <p className="m-0 [&>span]:whitespace-normal">
                  <Badge tone="attention">{t(`slider-row.not-shown.${slider.reason}`)}</Badge>
                </p>
              )}
            </>
          )}
          {stats === null ? null : (
            <p className="break-words text-sm text-fg-muted" data-module-stats={stats.state}>
              {stats.state === 'ready'
                ? t('module-stats.ready', {
                    views: numbers.format(stats.counts.impressions),
                    clicks: numbers.format(stats.counts.clicks),
                    days: 30,
                  })
                : t(`module-stats.${stats.state}`)}
            </p>
          )}
        </div>
      </div>
      {editable ? (
        <div className="flex flex-wrap items-center gap-1 max-sm:gap-0">
          <IconButton
            icon="chevron-up"
            label={t('tools.up', { name })}
            disabled={busy || index === 0}
            data-move={`${placement.id}:-1`}
            onClick={() => onMove(-1)}
          />
          <IconButton
            icon="chevron-down"
            label={t('tools.down', { name })}
            disabled={busy || index === count - 1}
            data-move={`${placement.id}:1`}
            onClick={() => onMove(1)}
          />
          {isSlider ? (
            <span aria-hidden="true" className="px-1 text-sm text-fg-muted max-sm:hidden">
              {t('slider-row.shown')}
            </span>
          ) : null}
          <Switch
            checked={placement.enabled}
            disabled={busy}
            // A larger hit area for touch (the switch itself is 24 px tall).
            className="relative after:absolute after:-inset-2.5 after:content-['']"
            aria-label={isSlider ? t('slider-row.shown') : t('show-switch', { name })}
            onCheckedChange={onToggle}
          />
          {canEditModule ? (
            <Button variant="secondary" disabled={busy} onClick={onEdit}>
              {t('edit')}
              <span className="sr-only"> {name}</span>
            </Button>
          ) : null}
          <Menu
            label={t('more', { name })}
            items={[
              ...(onMoveTo === undefined
                ? []
                : [
                    {
                      id: 'move-to',
                      label: t('layout.move-to'),
                      disabled: busy,
                      onSelect: onMoveTo,
                    },
                  ]),
              ...(onConvert === undefined
                ? []
                : [
                    {
                      id: 'convert',
                      label: t(
                        placement.module === 'tiles' ? 'convert-slider-menu' : 'convert-menu',
                      ),
                      disabled: busy,
                      onSelect: onConvert,
                    },
                  ]),
              ...(placement.module === 'showcase' && typeof placement.config.showcaseId === 'string'
                ? [
                    {
                      id: 'open-showcase',
                      label: t('open-showcase'),
                      onSelect: () =>
                        router.push(showcasePath(String(placement.config.showcaseId))),
                    },
                  ]
                : []),
              ...(isSlider && slider?.status != null
                ? [
                    {
                      id: 'edit-slides',
                      label: t('edit-slides'),
                      onSelect: () =>
                        router.push(`${SLIDERS_PATH}/${String(placement.config.sliderId)}`),
                    },
                  ]
                : []),
              {
                id: 'remove',
                label: t('remove'),
                icon: 'trash',
                tone: 'critical',
                disabled: busy || count <= min,
                ...(count <= min ? { reason: t('remove-min', { min }) } : {}),
                onSelect: onRemove,
              },
            ]}
          />
        </div>
      ) : null}
    </li>
  );
}
