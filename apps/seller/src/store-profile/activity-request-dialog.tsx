'use client';

import {
  Banner,
  Button,
  Dialog,
  SearchSelect,
  TextAreaField,
  type SearchSelectOption,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { activityName } from '../setup/activity-name.ts';
import { MAX_EXTRA_ACTIVITIES } from '../setup/types.ts';
import {
  ACTIVITY_NOTE_MAX,
  ACTIVITY_REQUESTS_PATH,
  requestProblemOf,
  sameSet,
  type ActivityCatalogue,
  type ActivityRequest,
  type ActivitySet,
  type RequestProblem,
} from './business-activities.ts';

/**
 * "Request a change…" (business activities v2 phase 3): the seller picks the main activity and up
 * to nine more, starting from what the store carries, and may add a short note for the team. It
 * is a request: nothing changes until an admin approves it. Full screen below 640 px.
 */
export function ActivityRequestDialog({
  open,
  assigned,
  catalogue,
  locale,
  csrfToken,
  onClose,
  onSent,
}: {
  readonly open: boolean;
  readonly assigned: ActivitySet;
  readonly catalogue: ActivityCatalogue;
  readonly locale: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onSent: (request: ActivityRequest) => void;
}) {
  const t = useTranslations();
  const [main, setMain] = useState<string | null>(assigned.mainActivityId);
  const [extras, setExtras] = useState<readonly string[]>(assigned.extraActivityIds);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<RequestProblem | null>(null);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const options = useMemo<SearchSelectOption[]>(
    () =>
      catalogue.items
        .map((choice) => ({
          value: choice.id,
          label: activityName(choice, locale, catalogue.defaultLocale),
        }))
        .sort((a, b) => a.label.localeCompare(b.label, locale)),
    [catalogue, locale],
  );
  const optionOf = (id: string): SearchSelectOption =>
    options.find((option) => option.value === id) ?? {
      value: id,
      label: t('store-profile.activities.unknown'),
    };
  const labels = {
    search: t('sellers.activity.labels.search'),
    noResults: t('sellers.activity.labels.no-results'),
    empty: t('sellers.activity.labels.no-other'),
    loading: t('sellers.activity.labels.loading'),
    retry: t('sellers.activity.labels.retry'),
    remove: (name: string) => t('sellers.activity.labels.remove', { name }),
    limitReached: (max: number) => t('sellers.activity.labels.limit-reached', { max }),
    none: t('sellers.activity.labels.none'),
  };
  const fieldError = (path: string): string | undefined => {
    const key = problem?.fields[path];
    return key === undefined ? undefined : t(key, { max: MAX_EXTRA_ACTIVITIES });
  };

  function reset() {
    setMain(assigned.mainActivityId);
    setExtras(assigned.extraActivityIds);
    setNote('');
    setProblem(null);
  }

  function close() {
    if (busy.current) return;
    reset();
    onClose();
  }

  async function send() {
    if (busy.current) return;
    if (main === null) {
      setProblem({
        form: null,
        fields: { mainActivityId: 'store-profile.activities.request.error.main-required' },
      });
      return;
    }
    const wanted = { mainActivityId: main, extraActivityIds: extras.filter((id) => id !== main) };
    if (sameSet(assigned, wanted)) {
      setProblem({ form: 'store-profile.activities.request.error.unchanged', fields: {} });
      return;
    }
    busy.current = true;
    setSending(true);
    setProblem(null);
    const trimmed = note.trim();
    const result = await callApi<ActivityRequest>(
      'POST',
      ACTIVITY_REQUESTS_PATH,
      trimmed === '' ? wanted : { ...wanted, note: trimmed },
      csrfToken,
    );
    busy.current = false;
    setSending(false);
    if (result.ok) {
      reset();
      onSent(result.body);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(requestProblemOf(result.failure));
  }

  return (
    <Dialog
      open={open}
      size="form"
      title={t('store-profile.activities.request.title')}
      onClose={close}
      actions={
        <>
          <Button variant="secondary" onClick={close} disabled={sending}>
            {t('store-profile.activities.request.cancel')}
          </Button>
          <Button
            onClick={() => void send()}
            loading={sending}
            loadingLabel={t('store-profile.activities.request.sending')}
          >
            {t('store-profile.activities.request.send')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">{t('store-profile.activities.request.help')}</p>
        {problem?.form ? (
          <div aria-live="polite">
            <Banner tone="critical">
              {t(problem.form, { seconds: problem.retryAfterSeconds ?? 0 })}
            </Banner>
          </div>
        ) : null}
        <SearchSelect
          name="mainActivityId"
          label={t('sellers.activity.main.label')}
          placeholder={t('sellers.activity.main.placeholder')}
          error={fieldError('mainActivityId')}
          options={options}
          value={main === null ? null : optionOf(main)}
          alwaysSearch
          labels={labels}
          onChange={(next) => {
            setMain(next === null ? null : next.value);
            // The main activity is never also an extra.
            if (next !== null) setExtras((current) => current.filter((id) => id !== next.value));
          }}
        />
        <SearchSelect
          multiple
          name="extraActivityIds"
          label={t('sellers.activity.extra.label')}
          placeholder={t('sellers.activity.extra.placeholder')}
          help={t('sellers.activity.extra.help', { max: MAX_EXTRA_ACTIVITIES })}
          error={fieldError('extraActivityIds')}
          options={options.filter((option) => option.value !== main)}
          value={extras.map(optionOf)}
          max={MAX_EXTRA_ACTIVITIES}
          alwaysSearch
          labels={labels}
          onChange={(next) => setExtras(next.map((option) => option.value))}
        />
        <TextAreaField
          label={t('store-profile.activities.request.note.label')}
          optionalLabel={t('store-profile.activities.request.note.optional')}
          help={t('store-profile.activities.request.note.help')}
          value={note}
          maxLength={ACTIVITY_NOTE_MAX}
          rows={3}
          dir="auto"
          error={fieldError('note')}
          counter={t('store-profile.activities.request.note.counter', {
            // The API counts characters (code points), not UTF-16 units.
            count: [...note].length,
            max: ACTIVITY_NOTE_MAX,
          })}
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
    </Dialog>
  );
}
