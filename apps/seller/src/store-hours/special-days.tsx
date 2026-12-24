'use client';

import { Badge, Button, Icon, IconButton, SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { CalendarDialog } from './calendar-dialog.tsx';
import { countDays, tidyGroups, type SpecialGroup } from './hours.ts';
import { SpecialDayDialog } from './special-day-dialog.tsx';
import type { StoreHoursView } from './types.ts';
import { useHoursWords } from './wording.ts';

type Open =
  | { readonly kind: 'calendar' }
  | { readonly kind: 'edit'; readonly group: SpecialGroup }
  | { readonly kind: 'add'; readonly label: string };

/** The days that differ from the week: closed, or with hours of their own. */
export function SpecialDays({
  groups,
  view,
  today,
  canEdit,
  errors,
  listError,
  onChange,
}: {
  readonly groups: readonly SpecialGroup[];
  readonly view: StoreHoursView;
  readonly today: string;
  readonly canEdit: boolean;
  /** By the first day of the row. */
  readonly errors: ReadonlyMap<string, string>;
  /** What is wrong with the special days together. */
  readonly listError: string | undefined;
  readonly onChange: (groups: readonly SpecialGroup[]) => void;
}) {
  const t = useTranslations('store-hours');
  const words = useHoursWords();
  const { ask, dialog } = useConfirmRemove();
  const [open, setOpen] = useState<Open | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const removed = useRef<number | null>(null);
  // The button that had the focus is gone with its row: the next row takes it, or Add a day.
  useEffect(() => {
    const index = removed.current;
    if (index === null) return;
    removed.current = null;
    const next = root.current?.querySelectorAll<HTMLElement>('[data-edit-day]')[index];
    (next ?? root.current?.querySelector<HTMLElement>('[data-add-day]'))?.focus();
  }, [groups]);
  const { calendar, limits } = view;
  const full = countDays(groups) >= limits.specialDaysMax;
  const hasCalendar = calendar.holidays.length + calendar.occasions.length > 0;
  const close = () => setOpen(null);
  const put = (next: readonly SpecialGroup[], without?: SpecialGroup) => {
    onChange(tidyGroups([...groups.filter((one) => one !== without), ...next]));
    close();
  };

  return (
    <div ref={root}>
      <SettingsSection title={t('special.title')} description={t('special.help')}>
        {canEdit ? (
          <div className="flex flex-wrap gap-2 border-b border-line-row px-5 py-3">
            <Button
              variant="secondary"
              data-add-day
              disabled={full}
              onClick={() => setOpen({ kind: 'add', label: '' })}
            >
              <Icon name="plus" />
              {t('special.add')}
            </Button>
            {hasCalendar ? (
              <Button
                variant="secondary"
                disabled={full}
                onClick={() => setOpen({ kind: 'calendar' })}
              >
                <Icon name="calendar" />
                {t('special.calendar')}
              </Button>
            ) : null}
            {full ? (
              <p className="basis-full text-sm text-fg-muted">
                {t('special.full', { max: limits.specialDaysMax })}
              </p>
            ) : null}
          </div>
        ) : null}
        {listError === undefined ? null : (
          <p role="alert" className="px-5 pt-3 text-sm text-critical-fg">
            {listError}
          </p>
        )}
        {groups.length === 0 ? (
          <p className="px-5 py-4 text-sm text-fg-muted">{t('special.empty')}</p>
        ) : (
          <ul aria-label={t('special.title')}>
            {groups.map((group, index) => {
              const range = words.range(group);
              const name =
                group.label === '' ? range : t('special.name', { name: group.label, range });
              const error = errors.get(group.first);
              return (
                <li
                  key={group.first}
                  className="flex items-start gap-3 border-b border-line-row px-5 py-3 last:border-b-0"
                >
                  <div className="grid min-w-0 flex-1 gap-x-6 gap-y-1 text-sm @[39rem]:grid-cols-[14rem_minmax(0,1fr)]">
                    <span className="font-medium text-fg">{range}</span>
                    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-fg-secondary">
                      {group.label === '' ? null : (
                        <span className="break-words">{group.label}</span>
                      )}
                      {group.periods.length === 0 ? (
                        <Badge tone="neutral">{t('closed')}</Badge>
                      ) : (
                        <span className="tabular-nums">{words.periods(group.periods)}</span>
                      )}
                    </span>
                    {error === undefined ? null : (
                      <p role="alert" className="text-critical-fg @[39rem]:col-span-2">
                        {error}
                      </p>
                    )}
                  </div>
                  {canEdit ? (
                    <div className="flex shrink-0 gap-1">
                      <IconButton
                        icon="pencil"
                        data-edit-day
                        label={t('special.edit', { name })}
                        onClick={() => setOpen({ kind: 'edit', group })}
                      />
                      <IconButton
                        icon="trash"
                        label={t('special.remove', { name })}
                        onClick={() =>
                          ask({
                            what: { name },
                            effect: 'save',
                            onConfirm: () => {
                              removed.current = index;
                              onChange(groups.filter((one) => one !== group));
                            },
                          })
                        }
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {dialog}
        {open?.kind === 'calendar' ? (
          <CalendarDialog
            calendar={calendar}
            groups={groups}
            room={limits.specialDaysMax - countDays(groups)}
            onClose={close}
            onAdd={(days) => put(days)}
            onOccasion={(label) => setOpen({ kind: 'add', label })}
          />
        ) : null}
        {open?.kind === 'add' || open?.kind === 'edit' ? (
          <SpecialDayDialog
            key={open.kind === 'add' ? `add ${open.label}` : open.group.first}
            group={open.kind === 'edit' ? open.group : null}
            label={open.kind === 'add' ? open.label : open.group.label}
            others={groups.filter((one) => open.kind === 'add' || one !== open.group)}
            today={today}
            limits={limits}
            onClose={close}
            onApply={(group) => put([group], open.kind === 'edit' ? open.group : undefined)}
          />
        ) : null}
      </SettingsSection>
    </div>
  );
}
