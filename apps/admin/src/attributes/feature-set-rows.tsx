'use client';

import {
  Badge,
  BottomSheet,
  Icon,
  IconButton,
  Menu,
  SegmentedControl,
  type MenuItem,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { EditorEntry } from './feature-set-editor-model.ts';
import type { RequirementLevel } from './types.ts';
import { DragHandle, type DragParts } from './feature-set-dnd.tsx';
import { useCompact } from './use-compact.ts';

/** The columns of a group's table: the type column folds into the code line below 1024 px. */
export const COLUMNS =
  'grid-cols-[minmax(0,1fr)_21rem_8.5rem] xl:grid-cols-[minmax(0,1fr)_7rem_21rem_8.5rem]';

export const LEVELS: readonly RequirementLevel[] = ['required', 'recommended', 'optional'];

/** One move the row offers; `reason` is why it is unavailable. */
export interface RowAction {
  readonly id: string;
  readonly label: string;
  readonly tone?: 'default' | 'critical';
  readonly disabled?: boolean;
  readonly reason?: string;
  readonly onSelect: () => void;
}

/** A card is dragged by pointer or long press only: Space and Enter stay with the buttons in it. */
function touchOnly(listeners: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(listeners).filter(([key]) => key !== 'onKeyDown'));
}

const TONE: Record<RequirementLevel, 'info' | 'neutral' | 'attention'> = {
  required: 'attention',
  recommended: 'info',
  optional: 'neutral',
};

/**
 * One attribute of a group, as a row of the group's table: its name with badges and its code, its
 * type, its requirement (three buttons side by side), then the move arrows and a menu. On a phone
 * the row is a two-line card with the requirement as a chip and one menu button that opens a sheet.
 */
export function FeatureSetRow({
  entry,
  name,
  first,
  last,
  readOnly = false,
  core = false,
  levelLocked = false,
  actions,
  onLevel,
  onUp,
  onDown,
  drag,
}: {
  readonly entry: EditorEntry;
  readonly name: string;
  readonly first: boolean;
  readonly last: boolean;
  readonly readOnly?: boolean;
  /** A member of the core group: fixed in place, so no move arrows. */
  readonly core?: boolean;
  /** The requirement cannot change (the core brand is always Required). */
  readonly levelLocked?: boolean;
  readonly actions: readonly RowAction[];
  readonly onLevel: (level: RequirementLevel) => void;
  readonly onUp: () => void;
  readonly onDown: () => void;
  /** Present in the editor for rows that can be dragged (not core, not read-only). */
  readonly drag?: DragParts;
}) {
  const t = useTranslations('attributes.feature-sets.editor');
  const ta = useTranslations('attributes');
  const phone = useCompact();
  const [sheet, setSheet] = useState(false);
  const levelOptions = LEVELS.map((level) => ({ value: level, label: t(`level.${level}`) }));
  const lockedNote = levelLocked ? (
    <span className="flex items-center gap-1 text-sm text-fg-muted">
      <Icon name="lock" />
      {t('always-required')}
    </span>
  ) : null;
  const type = entry.dataType === null ? '' : ta(`type.${entry.dataType}`);
  const badges = (
    <>
      {entry.isVariantOption ? <Badge tone="info">{ta('badge.variant')}</Badge> : null}
      {entry.material ? <Badge tone="attention">{ta('badge.material')}</Badge> : null}
    </>
  );
  const menuItems: readonly MenuItem[] = actions.map((action) => ({
    id: action.id,
    label: action.label,
    ...(action.tone === undefined ? {} : { tone: action.tone }),
    ...(action.disabled === undefined ? {} : { disabled: action.disabled }),
    ...(action.reason === undefined ? {} : { reason: action.reason }),
    onSelect: action.onSelect,
  }));

  const title = (
    <span className="flex min-w-0 flex-col">
      <span className="flex min-w-0 items-center gap-2">
        <span className="line-clamp-2 min-w-0 font-medium break-words text-fg" title={name}>
          <bdi>{name}</bdi>
        </span>
        <span className="flex shrink-0 gap-1">{badges}</span>
      </span>
      <span className="truncate text-sm text-fg-muted" title={entry.code}>
        <bdi>{entry.code}</bdi>
        {type === '' ? null : <span className="xl:hidden">{` · ${type}`}</span>}
      </span>
    </span>
  );

  const dragStyle = drag === undefined ? undefined : drag.style;
  const dragClass = drag?.dragging === true ? 'relative z-10 bg-surface opacity-60 shadow-md' : '';
  // The core group's rows stay put: a blank of the handle's width keeps their names in line.
  const spacer =
    core && !readOnly ? (
      <span aria-hidden="true" className="size-(--mp-size-control-sm) shrink-0" />
    ) : null;

  if (phone) {
    return (
      <li
        data-row={entry.code}
        ref={drag?.setNodeRef}
        style={drag === undefined ? undefined : { ...dragStyle, WebkitTouchCallout: 'none' }}
        {...(drag === undefined ? {} : touchOnly(drag.listeners))}
        className={`flex items-center gap-2 px-3 py-2 ${drag === undefined ? '' : 'select-none'} ${dragClass}`}
      >
        <div className="min-w-0 flex-1">{title}</div>
        <Badge tone={TONE[entry.level]}>{t(`level.${entry.level}`)}</Badge>
        {readOnly ? null : (
          <>
            <IconButton
              icon="more-horizontal"
              label={t('row-actions', { attribute: entry.code })}
              className="size-11"
              onClick={() => setSheet(true)}
            />
            <BottomSheet
              open={sheet}
              title={name}
              closeLabel={t('close')}
              onClose={() => setSheet(false)}
            >
              <div className="flex flex-col gap-3 p-4">
                <SegmentedControl
                  className="w-full"
                  touch
                  disabled={levelLocked}
                  {...(levelLocked ? { hint: t('always-required') } : {})}
                  label={t('level-of', { attribute: entry.code })}
                  value={entry.level}
                  options={levelOptions}
                  onChange={(value) => onLevel(value as RequirementLevel)}
                />
                {lockedNote}
                <ul className="flex flex-col">
                  {actions.map((action) => (
                    <li key={action.id}>
                      <button
                        type="button"
                        disabled={action.disabled === true}
                        title={action.reason}
                        onClick={() => {
                          setSheet(false);
                          action.onSelect();
                        }}
                        className={`min-h-11 w-full rounded-md px-2 text-start hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40 ${
                          action.tone === 'critical' ? 'text-critical-fg' : 'text-fg'
                        }`}
                      >
                        {action.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </BottomSheet>
          </>
        )}
      </li>
    );
  }

  return (
    <li
      data-row={entry.code}
      ref={drag?.setNodeRef}
      style={dragStyle}
      className={`grid ${COLUMNS} items-center gap-3 px-3 py-2 ${dragClass}`}
    >
      <span className="flex min-w-0 items-center gap-1">
        {drag === undefined ? (
          spacer
        ) : (
          <DragHandle
            drag={drag}
            label={t('drag-row', { attribute: entry.code })}
            hint={t('drag-hint')}
          />
        )}
        <span className="min-w-0 flex-1">{title}</span>
      </span>
      <span className="hidden truncate text-sm text-fg-muted xl:block" title={type}>
        {type}
      </span>
      {readOnly ? (
        <Badge tone={TONE[entry.level]}>{t(`level.${entry.level}`)}</Badge>
      ) : (
        <SegmentedControl
          disabled={levelLocked}
          {...(levelLocked ? { hint: t('always-required') } : {})}
          label={t('level-of', { attribute: entry.code })}
          value={entry.level}
          options={levelOptions}
          onChange={(value) => onLevel(value as RequirementLevel)}
        />
      )}
      {readOnly ? (
        <span />
      ) : core ? (
        <span className="flex items-center justify-end gap-1">
          {lockedNote}
          {menuItems.length === 0 ? null : (
            <Menu label={t('row-actions', { attribute: entry.code })} items={menuItems} />
          )}
        </span>
      ) : (
        <span className="flex items-center justify-end gap-1">
          {core ? null : (
            <>
              <IconButton
                icon="chevron-up"
                label={t('entry-up', { attribute: entry.code })}
                {...(first ? { title: t('already-first') } : {})}
                data-move="up"
                aria-disabled={first || undefined}
                className={first ? 'opacity-40' : ''}
                onClick={() => {
                  if (!first) onUp();
                }}
              />
              <IconButton
                icon="chevron-down"
                label={t('entry-down', { attribute: entry.code })}
                {...(last ? { title: t('already-last') } : {})}
                data-move="down"
                aria-disabled={last || undefined}
                className={last ? 'opacity-40' : ''}
                onClick={() => {
                  if (!last) onDown();
                }}
              />
            </>
          )}
          {menuItems.length === 0 ? null : (
            <Menu label={t('row-actions', { attribute: entry.code })} items={menuItems} />
          )}
        </span>
      )}
    </li>
  );
}
