'use client';

import { Banner, Button, Card, TextAreaField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { newChecklistRow, type ChecklistRow } from './activity-form.ts';
import { CHECKLIST_ITEM_MAX, CHECKLIST_MAX } from './types.ts';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';

/**
 * The Review checklist card of an activity page (business activities v2, phase 5; design 7.2):
 * the simple checks a reviewer ticks when approving a seller, or a seller's first product, in this
 * activity. Items are edited in place and saved with the page's save bar; a blank row is dropped
 * on save. Items are not certificates: the API refuses claim words (halal and the like) in them.
 */
export function ReviewChecklistCard({
  rows,
  readOnly,
  errors,
  onChange,
}: {
  readonly rows: readonly ChecklistRow[];
  readonly readOnly: boolean;
  /** Message keys under `business-activities.form.error`, by row key; `all` for the list. */
  readonly errors: Readonly<Record<string, string>> | undefined;
  readonly onChange: (rows: readonly ChecklistRow[]) => void;
}) {
  const t = useTranslations('business-activities.page.checklist');
  const tf = useTranslations('business-activities.form');
  const removal = useConfirmRemove();
  const msg = (code: string | undefined) => (code === undefined ? undefined : tf(`error.${code}`));
  const move = (index: number, by: -1 | 1) => {
    const next = [...rows];
    const [row] = next.splice(index, 1);
    if (row === undefined) return;
    next.splice(index + by, 0, row);
    onChange(next);
  };
  const listError = msg(errors?.['all']);

  return (
    <Card title={t('title')}>
      {removal.dialog}
      <p className="m-0 text-sm text-fg-muted">{t('help')}</p>
      {listError === undefined ? null : <Banner tone="critical">{listError}</Banner>}
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-fg-muted">{readOnly ? t('empty-read') : t('empty')}</p>
      ) : (
        <ol className="m-0 flex list-none flex-col gap-3 p-0">
          {rows.map((row, index) => (
            <li key={row.key} className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <div className="min-w-0 flex-1">
                <TextAreaField
                  name={`checklist-${row.key}`}
                  rows={2}
                  label={t('item', { number: index + 1 })}
                  value={row.text}
                  maxLength={CHECKLIST_ITEM_MAX}
                  readOnly={readOnly}
                  error={msg(errors?.[row.key])}
                  onChange={(event) =>
                    onChange(
                      rows.map((other) =>
                        other.key === row.key ? { ...other, text: event.target.value } : other,
                      ),
                    )
                  }
                />
              </div>
              {readOnly ? null : (
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={index === 0}
                    aria-label={t('up', { number: index + 1 })}
                    onClick={() => move(index, -1)}
                  >
                    {t('up-short')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={index === rows.length - 1}
                    aria-label={t('down', { number: index + 1 })}
                    onClick={() => move(index, 1)}
                  >
                    {t('down-short')}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={t('remove', { number: index + 1 })}
                    onClick={() =>
                      removal.ask({
                        what:
                          row.text.trim() === '' ? { thing: 'item' } : { name: row.text.trim() },
                        effect: 'save',
                        onConfirm: () => onChange(rows.filter((other) => other.key !== row.key)),
                      })
                    }
                  >
                    {t('remove-short')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
      {readOnly ? null : (
        <div className="flex items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            disabled={rows.length >= CHECKLIST_MAX}
            onClick={() => onChange([...rows, newChecklistRow()])}
          >
            {t('add')}
          </Button>
          <span className="text-sm text-fg-muted">
            {t('count', { count: rows.length, max: CHECKLIST_MAX })}
          </span>
        </div>
      )}
    </Card>
  );
}
