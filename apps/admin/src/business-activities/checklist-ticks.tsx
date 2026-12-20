'use client';

import { Badge, CheckboxRow } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The id of the help line, named by a disabled Approve button so it says why it waits. */
export const CHECKLIST_HELP_ID = 'review-checklist-help';

/** One activity's review checklist as a reviewer sees it before approving. */
export interface TickGroup {
  readonly key: string;
  /** The activity's name (or code when it has none). */
  readonly title: string;
  readonly main: boolean;
  readonly active: boolean;
  readonly items: readonly { readonly id: string; readonly text: string }[];
}

/**
 * The review checklist ticks of an approval (business activities v2, phase 5; ADR-0040 decision
 * 4): one group per activity, one checkbox per item (a confirmation before the Approve button,
 * so a checkbox, not a toggle). Items the API named as missing are marked. Text is admin-written:
 * plain text only.
 */
export function ChecklistTicks({
  groups,
  ticked,
  missing,
  disabled,
  onChange,
}: {
  readonly groups: readonly TickGroup[];
  readonly ticked: ReadonlySet<string>;
  readonly missing: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onChange: (next: ReadonlySet<string>) => void;
}) {
  const t = useTranslations('business-activities.ticks');
  const shown = groups.filter((group) => group.items.length > 0);
  if (shown.length === 0) return null;
  const total = shown.reduce((sum, group) => sum + group.items.length, 0);
  const done = shown.reduce(
    (sum, group) => sum + group.items.filter((item) => ticked.has(item.id)).length,
    0,
  );
  return (
    <div className="flex flex-col gap-3" role="group" aria-label={t('title')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="m-0 text-sm font-medium text-fg">{t('title')}</h4>
        <span className="text-sm text-fg-muted">{t('count', { done, total })}</span>
      </div>
      <p id={CHECKLIST_HELP_ID} className="m-0 text-sm text-fg-muted">
        {t('help')}
      </p>
      {shown.map((group) => (
        <fieldset key={group.key} className="m-0 flex flex-col gap-2 border-0 p-0">
          <legend className="mb-1 flex flex-wrap items-center gap-2 text-sm font-medium text-fg">
            {group.title}
            {group.main ? <Badge tone="neutral">{t('main')}</Badge> : null}
            {group.active ? null : <Badge tone="attention">{t('inactive')}</Badge>}
          </legend>
          {group.items.map((item) => (
            <CheckboxRow
              key={item.id}
              label={item.text}
              touch
              checked={ticked.has(item.id)}
              disabled={disabled}
              {...(missing.has(item.id) && !ticked.has(item.id) ? { help: t('missing') } : {})}
              onChange={(event) => {
                const next = new Set(ticked);
                if (event.target.checked) next.add(item.id);
                else next.delete(item.id);
                onChange(next);
              }}
            />
          ))}
        </fieldset>
      ))}
    </div>
  );
}
