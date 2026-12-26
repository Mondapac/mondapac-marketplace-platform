'use client';

import { Banner, Button, Dialog, Select, TextAreaField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { activityProblemOf } from './activity-errors.ts';
import {
  API_ACTIVITIES,
  type ActivityListExtras,
  type ActivityPage,
  type ActivityRow,
  type BulkResult,
  type ImpactBody,
} from './types.ts';
import { useActivityCall } from './use-activity-call.ts';
import { localizedEntry } from '../shared/localized.ts';

export type RetireAction = 'activate' | 'deactivate' | 'delete';
export type RetireRow = ActivityRow & Partial<ActivityListExtras>;

export const REASON_MAX = 300;

/** Whether an action applies to an activity: the rest are skipped, not refused one by one. */
export function appliesTo(action: RetireAction, row: RetireRow): boolean {
  if (action === 'deactivate') return row.status === 'active';
  if (action === 'activate') return row.status === 'inactive';
  // Only an inactive activity that no seller carries is deleted.
  return row.status === 'inactive' && row.sellerCount === 0;
}

const sum = (values: readonly (number | null | undefined)[]): number | null =>
  values.some((value) => value === null || value === undefined)
    ? null
    : values.reduce<number>((total, value) => total + (value ?? 0), 0);

/**
 * Activate, Deactivate or Delete one or several business activities (confirmation level 2). It
 * names the activities and what follows: for Deactivate, the sellers that carry them, the ones
 * that have one as main activity (they need a replacement, an active activity not in the choice)
 * and the published products (which stay), and it asks why. One call to the bulk route does all of
 * them, each checked on its own, so a result may be partial: the dialog then lists what was refused
 * and the list is read again when it closes. Deactivate and Delete ask for a fresh two-step code.
 */
export function ActivityRetireDialog({
  action,
  rows,
  nameOf,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly action: RetireAction;
  readonly rows: readonly RetireRow[];
  readonly nameOf: (row: RetireRow) => string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /**
   * Some activities changed: the list is read again and the notice says how many. `partial`: the
   * dialog stays open to list what was refused.
   */
  readonly onChanged: (count: number, partial: boolean) => void;
}) {
  const pageLocale = useLocale();
  const t = useTranslations('business-activities.retire');
  const tr = useTranslations();
  const call = useActivityCall(csrfToken);
  const cancel = useRef<HTMLButtonElement>(null);
  const eligible = useMemo(() => rows.filter((row) => appliesTo(action, row)), [action, rows]);
  const skipped = rows.length - eligible.length;
  const [reason, setReason] = useState('');
  const [replacement, setReplacement] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [replacementError, setReplacementError] = useState<string | null>(null);
  const [refused, setRefused] = useState<readonly { name: string; key: string }[] | null>(null);
  const [options, setOptions] = useState<
    readonly { readonly value: string; readonly label: string }[] | null
  >(null);
  // A fresh count for one activity (the row's own count is as old as the list).
  const [fresh, setFresh] = useState<ImpactBody['impact'] | null>(null);

  const deactivating = action === 'deactivate';
  const single = eligible.length === 1 ? eligible[0] : undefined;

  useEffect(() => {
    if (!deactivating) return;
    let current = true;
    void callApi<Partial<ActivityPage>>('GET', `${API_ACTIVITIES}?status=active&limit=100`).then(
      (answer) => {
        if (!current) return;
        if (!answer.ok || answer.body.items === undefined) {
          setOptions([]);
          return;
        }
        setOptions(
          answer.body.items.map((item) => ({
            value: item.id,
            label: localizedEntry(item.names, pageLocale)?.text ?? item.code,
          })),
        );
      },
    );
    return () => {
      current = false;
    };
  }, [deactivating]);

  useEffect(() => {
    if (!deactivating || single === undefined) return;
    let current = true;
    void callApi<ImpactBody>('GET', `${API_ACTIVITIES}/${single.id}/impact`).then((answer) => {
      if (current && answer.ok) setFresh(answer.body.impact);
    });
    return () => {
      current = false;
    };
  }, [deactivating, single]);

  const sellers = fresh?.sellerCount ?? sum(eligible.map((row) => row.sellerCount));
  const mainSellers = fresh?.mainSellerCount ?? sum(eligible.map((row) => row.mainSellerCount));
  const products = fresh?.productCount ?? sum(eligible.map((row) => row.productCount));
  // Unknown counts count as "needed": the server refuses a missing replacement anyway.
  const needsReplacement = deactivating && (mainSellers === null || mainSellers > 0);
  const chosen = new Set(eligible.map((row) => row.id));
  const replacements = (options ?? []).filter((option) => !chosen.has(option.value));

  async function confirm() {
    if (eligible.length === 0) return;
    if (deactivating) {
      const text = reason.trim();
      setReasonError(text === '' ? t('error.reason-required') : null);
      const missing = needsReplacement && replacement === '';
      setReplacementError(missing ? t('error.replacement-required') : null);
      if (text === '' || missing) return;
    }
    const body = {
      ids: eligible.map((row) => row.id),
      ...(deactivating
        ? {
            reason: reason.trim(),
            ...(replacement === '' ? {} : { replacementActivityId: replacement }),
          }
        : {}),
    };
    const answer = await call.run<BulkResult>('POST', `${API_ACTIVITIES}/bulk/${action}`, body);
    if (!answer.ok) return;
    const failed = answer.body.results.filter((result) => !result.ok);
    const done = answer.body.results.length - failed.length;
    if (failed.length === 0) {
      onChanged(done, false);
      return;
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    setRefused(
      failed.map((result) => ({
        name: ((row) => (row === undefined ? result.id : nameOf(row)))(byId.get(result.id)),
        key: activityProblemOf({
          status: 409,
          code: result.code ?? 'unknown',
          ...(result.fields === undefined ? {} : { details: { fields: result.fields } }),
        }).key,
      })),
    );
    if (done > 0) onChanged(done, true);
  }

  const problem = call.problem;
  const title =
    rows.length === 1 && rows[0] !== undefined
      ? t(`title.${action}.one`, { name: nameOf(rows[0]) })
      : t(`title.${action}.many`, { count: eligible.length });
  const count = (value: number | null) => (value === null ? t('unknown') : String(value));

  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" disabled={call.pending} onClick={onClose}>
            {refused === null ? t('cancel') : t('close')}
          </Button>
          {refused !== null ? null : (
            <Button
              variant={action === 'activate' ? 'primary' : 'destructive-solid'}
              loading={call.pending}
              disabled={call.pending || eligible.length === 0}
              onClick={() => void confirm()}
            >
              {t(`yes.${action}`, { count: eligible.length })}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null ? null : <Banner tone="critical">{tr(problem.key)}</Banner>}
        {refused === null ? null : (
          <Banner tone="attention">
            <p>{t('partial', { count: refused.length })}</p>
            <ul className="mt-1 list-disc ps-5">
              {refused.map((item) => (
                <li key={item.name}>
                  <bdi>{item.name}</bdi>: {tr(item.key)}
                </li>
              ))}
            </ul>
          </Banner>
        )}
        {refused !== null ? null : (
          <>
            <p>{t(`body.${action}`, { count: eligible.length })}</p>
            {eligible.length > 1 ? (
              <ul className="list-disc ps-5">
                {eligible.map((row) => (
                  <li key={row.id} className="wrap-anywhere">
                    <bdi>{nameOf(row)}</bdi>
                  </li>
                ))}
              </ul>
            ) : null}
            {skipped > 0 ? (
              <p className="text-fg-muted">{t(`skipped.${action}`, { count: skipped })}</p>
            ) : null}
            {deactivating && eligible.length > 0 ? (
              <>
                <ul className="list-disc ps-5">
                  <li>{t('impact.sellers', { count: count(sellers) })}</li>
                  <li>{t('impact.main', { count: count(mainSellers) })}</li>
                  <li>{t('impact.products', { count: count(products) })}</li>
                </ul>
                {needsReplacement ? (
                  <Select
                    label={t('replacement.label')}
                    placeholder={t('replacement.placeholder')}
                    help={t('replacement.help')}
                    options={replacements}
                    value={replacement}
                    disabled={call.pending || options === null}
                    error={replacementError ?? undefined}
                    onChange={(event) => {
                      setReplacement(event.target.value);
                      setReplacementError(null);
                    }}
                  />
                ) : null}
                <TextAreaField
                  label={t('reason.label')}
                  help={t('reason.help')}
                  rows={3}
                  maxLength={REASON_MAX}
                  value={reason}
                  error={reasonError ?? undefined}
                  disabled={call.pending}
                  onChange={(event) => {
                    setReason(event.target.value);
                    setReasonError(null);
                  }}
                />
              </>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
