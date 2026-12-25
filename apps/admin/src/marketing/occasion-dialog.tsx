'use client';

import { Banner, Button, Dialog, TextAreaField, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import {
  MAX_NAME,
  MAX_TEXT,
  MAX_WHEN,
  OCCASION_FIELDS,
  occasionBody,
  occasionFormOf,
  occasionProblems,
  refusedFields,
  type OccasionField,
  type OccasionProblems,
} from './occasion-form.ts';
import { OCCASIONS_PATH, occasionItemPath, type OccasionRow } from './types.ts';

/** Why a command on an occasion did not go through, as a key under `campaigns.occasions.error`. */
export function occasionFailure(failure: { readonly status: number; readonly code: string }) {
  if (failure.code === 'network') return 'network';
  if (failure.status === 403) return 'denied';
  if (failure.code === 'marketing.changed' || failure.status === 404) return 'changed';
  if (failure.code === 'marketing.in-use') return 'in-use';
  return 'generic';
}

/** Adds an occasion, or changes one: its words, its time to prepare and its days in one year. */
export function OccasionDialog({
  saved,
  year,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  /** Null: a new one. */
  readonly saved: OccasionRow | null;
  readonly year: number;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (name: string) => void;
  /** The list on the page is old. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('campaigns');
  const to = useTranslations('campaigns.occasions');
  const [form, setForm] = useState(() => occasionFormOf(saved));
  const [problems, setProblems] = useState<OccasionProblems>({});
  const [failed, setFailed] = useState<ReturnType<typeof occasionFailure> | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const refuse = (found: OccasionProblems) => {
    setProblems(found);
    const first = OCCASION_FIELDS.find((field) => found[field] !== undefined);
    if (first !== undefined) {
      formRef.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
    }
    return first !== undefined;
  };

  async function save() {
    if (busy.current) return;
    setFailed(null);
    if (refuse(occasionProblems(form, saved))) return;
    busy.current = true;
    setSaving(true);
    const body = occasionBody(form, saved, year);
    const result = await (saved === null
      ? callApi('POST', OCCASIONS_PATH, body, csrfToken)
      : callApi('PATCH', occasionItemPath(saved.key), body, csrfToken));
    busy.current = false;
    setSaving(false);
    if (result.ok) {
      onDone(body.name);
      return;
    }
    if (result.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    if (refuse(refusedFields(result.failure))) return;
    const why = occasionFailure(result.failure);
    setFailed(why);
    if (why === 'changed') onStale();
  }
  const field = (name: OccasionField) => ({
    name,
    value: form[name],
    autoComplete: 'off',
    error: problems[name] === undefined ? undefined : to(`error.${problems[name]}`, { year }),
    onChange: (event: { target: { value: string } }) => {
      setForm((current) => ({ ...current, [name]: event.target.value }));
      setProblems((current) => ({ ...current, [name]: undefined }));
    },
  });
  const optionalLabel = to('form.optional');

  return (
    <Dialog
      open
      size="form"
      title={saved === null ? to('add') : to('form.edit-title', { name: saved.name })}
      onClose={() => (saving ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {t('dialog.cancel')}
          </Button>
          <Button type="submit" form="occasion-form" loading={saving}>
            {saved === null ? to('add') : to('form.save')}
          </Button>
        </>
      }
    >
      <form
        ref={formRef}
        id="occasion-form"
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {failed === null ? null : <Banner tone="critical">{to(`error.${failed}`)}</Banner>}
        <TextField
          label={to('form.name')}
          maxLength={MAX_NAME}
          help={saved === null || saved.campaigns === 0 ? undefined : to('form.renames')}
          {...field('name')}
        />
        <TextField
          label={to('form.when')}
          maxLength={MAX_WHEN}
          help={to('form.when-help')}
          {...field('when')}
        />
        <div className="flex flex-col gap-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              type="date"
              describedBy="occasion-days"
              label={to('form.starts', { year })}
              {...field('startsOn')}
            />
            <TextField
              type="date"
              describedBy="occasion-days"
              label={to('form.ends', { year })}
              {...field('endsOn')}
            />
          </div>
          <p id="occasion-days" className="text-sm text-fg-muted">
            {saved === null || saved.startsOn === null
              ? to('form.dates-later')
              : t('calendar.dialog.keeps')}
          </p>
        </div>
        <TextField
          label={to('form.weeks')}
          inputMode="numeric"
          maxLength={2}
          {...field('leadWeeks')}
        />
        <TextField
          label={to('form.categories')}
          optionalLabel={optionalLabel}
          help={to('form.categories-help')}
          {...field('categories')}
        />
        <TextAreaField
          label={to('form.text')}
          optionalLabel={optionalLabel}
          rows={2}
          maxLength={MAX_TEXT}
          {...field('suggestedText')}
        />
      </form>
    </Dialog>
  );
}
