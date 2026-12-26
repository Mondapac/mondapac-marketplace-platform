'use client';

import { Card, CARD_TABLE, Switch, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ActivitiesForm, WayForm } from './program-form.ts';
import type { ProgramWords } from './words.tsx';

/**
 * Points beside those of a purchase (marketing plan PR 6.5): a row for each way to earn, and the two
 * limits they share. The budget is the control on what they cost: once it is used, they stop.
 */
export function ActivitiesCard({
  form,
  given,
  words,
  errorOf,
  onChange,
  onTouched,
}: {
  readonly form: ActivitiesForm;
  /** Points these gave this month. */
  readonly given: number;
  readonly words: ProgramWords;
  readonly errorOf: (path: string) => string | undefined;
  readonly onChange: (form: ActivitiesForm) => void;
  readonly onTouched: (path: string) => void;
}) {
  const t = useTranslations('points-program.activities');
  const change = (index: number, patch: Partial<WayForm>) =>
    onChange({
      ...form,
      ways: form.ways.map((way, at) => (at === index ? { ...way, ...patch } : way)),
    });
  const isAnyOn = form.ways.some(({ on }) => on);
  /** What the fields for a whole number share. */
  const whole = (path: string, maxLength: number) => ({
    inputMode: 'numeric' as const,
    autoComplete: 'off',
    dir: 'ltr' as const,
    maxLength,
    error: errorOf(path),
    onBlur: () => onTouched(path),
  });

  return (
    <Card title={t('title')}>
      <p className="text-sm text-fg-muted">{t('help')}</p>
      <div className="overflow-x-auto max-lg:-mx-1 max-lg:px-1">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {(['way', 'points', 'rule', 'on'] as const).map((id) => (
                <th key={id} scope="col" className="px-4 py-3 text-start font-medium">
                  {t(id)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {form.ways.map(({ kind, on, points, perMonth, shops }, index) => {
              const way = words.wayName(kind);
              const path = `activities.ways.${index}`;
              return (
                <tr key={kind} className={CARD_TABLE.row}>
                  <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                    {way}
                    <span className="block text-sm font-normal text-fg-muted">
                      {t(`about.${kind}`)}
                    </span>
                  </th>
                  <td data-label={t('points')} className={CARD_TABLE.labelled}>
                    <div className="w-28">
                      <TextField
                        {...whole(`${path}.points`, 6)}
                        label={t('points-of', { way })}
                        hideFieldLabel
                        value={points}
                        onChange={(event) => change(index, { points: event.target.value })}
                      />
                    </div>
                  </td>
                  <td data-label={t('rule')} className={CARD_TABLE.labelled}>
                    {shops !== null ? (
                      <div className="w-28">
                        <TextField
                          {...whole(`${path}.shops`, 2)}
                          label={t('shops-of', { way })}
                          hideFieldLabel
                          help={t('shops')}
                          value={shops}
                          onChange={(event) => change(index, { shops: event.target.value })}
                        />
                      </div>
                    ) : perMonth !== null ? (
                      <div className="w-28">
                        <TextField
                          {...whole(`${path}.perMonth`, 2)}
                          label={t('times-of', { way })}
                          hideFieldLabel
                          help={t('times')}
                          value={perMonth}
                          onChange={(event) => change(index, { perMonth: event.target.value })}
                        />
                      </div>
                    ) : (
                      <span className="flex min-h-(--mp-size-control) items-center">
                        {t('once')}
                      </span>
                    )}
                  </td>
                  <td data-label={t('on')} className={CARD_TABLE.labelled}>
                    <span className="flex min-h-(--mp-size-control) items-center">
                      <Switch
                        checked={on}
                        aria-label={t('switch', { way })}
                        onCheckedChange={(next) => change(index, { on: next })}
                      />
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <TextField
          {...whole('activities.monthCap', 6)}
          label={t('month-cap')}
          help={t('month-cap-help')}
          value={form.monthCap}
          onChange={(event) => onChange({ ...form, monthCap: event.target.value })}
        />
        <TextField
          {...whole('activities.monthBudget', 13)}
          label={t('month-budget')}
          help={t('month-budget-help', { given: words.count(given) })}
          value={form.monthBudget}
          onChange={(event) => onChange({ ...form, monthBudget: event.target.value })}
        />
      </div>
      <p className="text-sm text-fg-muted">{t(form.wasSet || isAnyOn ? 'starts' : 'not-saved')}</p>
    </Card>
  );
}
