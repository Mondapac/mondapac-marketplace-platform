'use client';

import { Banner, RadioGroup, SettingsDrawer, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { useDrawerLabels } from '../settings/drawer-labels.ts';
import { isOutdated } from './errors.ts';
import { firstStartDay, parsePercent, percentInput, placeOf, rateOf, rateRows } from './rates.ts';
import {
  TAX_RATE_VERSIONS_PATH,
  VERSION_NAME_MAX,
  type RateTable,
  type RateVersion,
  type RateVersionList,
} from './types.ts';
import { useRateLabels } from './use-rate-labels.ts';
import { useTaxCall } from './use-tax-call.ts';

/**
 * A new version, filled with the rates in force, or a draft to go on with. It is saved as a draft,
 * which charges nothing until it is scheduled. The drawer is mounted per opening.
 */
export function VersionDrawer({
  list,
  draft,
  rates,
  csrfToken,
  onClose,
  onSaved,
}: {
  readonly list: RateVersionList;
  /** The draft to edit; null makes a new one. */
  readonly draft: RateVersion | null;
  /** The rates the form starts with. */
  readonly rates: RateTable;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The list changed: the page reads it again. */
  readonly onSaved: () => void;
}) {
  const t = useTranslations('tax.form');
  const errors = useTranslations('tax.error');
  const labelOf = useRateLabels(list.categories);
  const { send, pending, problem } = useTaxCall(csrfToken);
  const rows = rateRows(list.categories);
  const [name, setName] = useState(draft?.name ?? '');
  const [typed, setTyped] = useState(() =>
    rows.map((row) => {
      const bps = rateOf(rates, row);
      return bps === null ? '' : percentInput(bps);
    }),
  );
  const [startsNow, setStartsNow] = useState(draft?.startsNow ?? false);
  const [day, setDay] = useState(draft?.startsOn ?? '');
  const [tries, setTries] = useState(0);
  const fields = useRef<HTMLDivElement>(null);
  const refusal = useRef<HTMLDivElement>(null);
  const labels = useDrawerLabels(t('save'));
  const snapshot = JSON.stringify([name, typed, startsNow, day]);
  const [opened] = useState(snapshot);

  const tried = tries > 0;
  const firstDay = firstStartDay(list.now, list.timeZone);
  const parsed = typed.map(parsePercent);
  const nameProblem = name.trim() === '' ? t('name-required') : undefined;
  const dayProblem =
    startsNow || day >= firstDay ? undefined : t(day === '' ? 'day-required' : 'day-past');

  useEffect(() => {
    if (tries === 0) return;
    const wrong = fields.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    wrong?.focus();
    // In the middle, so its message is not behind the footer.
    wrong?.scrollIntoView?.({ block: 'center' });
  }, [tries]);

  // The refusal stands above the fields; Save is pressed at the other end.
  useEffect(() => {
    if (problem !== null) refusal.current?.scrollIntoView?.({ block: 'start' });
  }, [problem]);

  async function save() {
    setTries((n) => n + 1);
    if (nameProblem !== undefined || dayProblem !== undefined || parsed.includes(null)) return;
    const bps = (kind: string) => parsed[rows.findIndex((row) => row.kind === kind)];
    const body = {
      name: name.trim(),
      categoryRatesBps: Object.fromEntries(
        rows.flatMap((row, i) => (row.kind === 'category' ? [[row.code, parsed[i]]] : [])),
      ),
      deliveryRateBps: bps('delivery'),
      commissionRateBps: bps('commission'),
      defaultRateBps: bps('default'),
      ...(startsNow ? { startsNow: true } : { startsOn: day }),
    };
    const saved =
      draft === null
        ? await send('POST', TAX_RATE_VERSIONS_PATH, body)
        : await send('PUT', `${TAX_RATE_VERSIONS_PATH}/${encodeURIComponent(draft.id)}`, {
            version: draft.version,
            ...body,
          });
    if (saved === null) return;
    onSaved();
    onClose();
    toast.success(t('saved'));
  }

  return (
    <SettingsDrawer
      open
      title={draft === null ? t('new-title') : t('edit-title', { name: draft.name })}
      description={t(draft === null ? 'about-new' : 'about')}
      onClose={() => {
        onClose();
        // Somebody else changed the draft: the page is read again before it is opened once more.
        if (isOutdated(problem)) onSaved();
      }}
      onSubmit={() => void save()}
      pending={pending}
      dirty={snapshot !== opened}
      labels={labels}
      notice={
        problem === null ? undefined : (
          <div ref={refusal}>
            <Banner tone="critical">
              {errors(problem === 'changed' ? 'draft-changed' : problem)}
            </Banner>
          </div>
        )
      }
    >
      <div ref={fields} className="flex flex-col gap-4">
        <TextField
          label={t('name')}
          help={t('name-help')}
          value={name}
          maxLength={VERSION_NAME_MAX}
          autoComplete="off"
          error={tried ? nameProblem : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        {rows.map((row, i) => (
          <TextField
            key={row.kind === 'category' ? `category-${row.code}` : row.kind}
            label={t('rate', { name: labelOf(row) })}
            help={row.kind === 'category' ? undefined : t(`${row.kind}-help`)}
            inputMode="decimal"
            autoComplete="off"
            value={typed[i]}
            error={tried && parsed[i] === null ? t('rate-invalid') : undefined}
            onChange={(event) =>
              setTyped((all) => all.map((text, at) => (at === i ? event.target.value : text)))
            }
          />
        ))}
        <RadioGroup
          legend={t('start')}
          name="tax-version-start"
          value={startsNow ? 'now' : 'day'}
          options={[
            { value: 'day', label: t('start-day') },
            { value: 'now', label: t('start-now'), help: t('start-now-help') },
          ]}
          onChange={(value) => setStartsNow(value === 'now')}
        />
        {startsNow ? null : (
          <TextField
            type="date"
            label={t('day')}
            help={t('day-help', { place: placeOf(list.timeZone) })}
            min={firstDay}
            value={day}
            error={tried ? dayProblem : undefined}
            onChange={(event) => setDay(event.target.value)}
          />
        )}
      </div>
    </SettingsDrawer>
  );
}
