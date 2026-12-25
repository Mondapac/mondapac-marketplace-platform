'use client';

import { Banner, Button, Dialog, TextAreaField, toast, useConfirm } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { isOutdated } from './errors.ts';
import { percentOf, rateOf, rateRows, reasonProblem, startInMarket } from './rates.ts';
import {
  TAX_CANCEL_ACTION,
  REASON_MAX,
  REASON_MIN,
  TAX_SCHEDULE_ACTION,
  TAX_RATE_VERSIONS_PATH,
  type RateTable,
  type RateVersion,
  type RateVersionList,
} from './types.ts';
import { useRateLabels } from './use-rate-labels.ts';
import { useTaxCall } from './use-tax-call.ts';

/** The rates a version replaces at its start, with their name; null when they cannot be read. */
export function followedOf(
  list: RateVersionList,
  version: RateVersion,
): { readonly name: string | null; readonly rates: RateTable | null } {
  const id = version.follows?.versionId ?? null;
  if (id === null) return { name: null, rates: list.builtIn };
  const found = list.versions.find((other) => other.id === id);
  return { name: found?.name ?? null, rates: found?.rates ?? null };
}

/**
 * Schedule a draft, or cancel a version before its start (ADR-0073 decision 1): what changes, when, the
 * reason, then a two-step code that works for this version only. A refusal or a wrong code keeps the
 * reason; when the version changed meanwhile the list is read again and the dialog shows it anew.
 */
export function DecisionDialog({
  kind,
  list,
  version,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly kind: 'schedule' | 'cancel';
  readonly list: RateVersionList;
  readonly version: RateVersion;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<void>;
}) {
  const t = useTranslations('tax.decision');
  const tk = useTranslations(`tax.${kind}`);
  const errors = useTranslations('tax.error');
  const locale = useLocale();
  const labelOf = useRateLabels(list.categories);
  const { send, pending, problem, clear } = useTaxCall(csrfToken);
  const { ask, dialog } = useConfirm();
  const [reason, setReason] = useState('');
  const [tries, setTries] = useState(0);
  const form = useRef<HTMLDivElement>(null);
  const { name } = version;
  const wrong = reasonProblem(reason);
  const outdated = isOutdated(problem);

  useEffect(() => {
    if (tries > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [tries]);

  const followed = followedOf(list, version);
  const before = followed.name ?? t('built-in');
  const changes =
    followed.rates === null || version.rates === null
      ? null
      : rateRows(list.categories).flatMap((row) => {
          const [from, to] = [rateOf(followed.rates!, row), rateOf(version.rates!, row)];
          return from === null || to === null || from === to
            ? []
            : [t('change', { name: labelOf(row), from: percentOf(from), to: percentOf(to) })];
        });
  const start =
    version.startsAt === null
      ? t('at-once')
      : startInMarket(version.startsAt, locale, list.timeZone);

  function close() {
    if (pending) return;
    if (reason.trim() === '') onClose();
    else
      ask({
        title: t('leave-title'),
        body: t('leave-body'),
        confirmLabel: t('leave'),
        cancelLabel: t('stay'),
        onConfirm: onClose,
      });
  }

  async function confirm() {
    setTries((n) => n + 1);
    if (wrong !== null) return;
    const done = await send(
      'POST',
      `${TAX_RATE_VERSIONS_PATH}/${encodeURIComponent(version.id)}/${kind}`,
      {
        version: version.version,
        reason: reason.trim(),
        ...(kind === 'schedule' ? { followsId: version.follows?.versionId ?? null } : {}),
      },
      {
        actionKey: kind === 'schedule' ? TAX_SCHEDULE_ACTION : TAX_CANCEL_ACTION,
        subject: version.subject,
      },
    );
    if (done === null) return;
    onClose();
    toast.success(tk('done', { name }));
    await onReload();
  }

  return (
    <>
      <Dialog
        open
        size="form"
        title={tk('title', { name })}
        onClose={close}
        actions={
          <>
            <Button variant="secondary" disabled={pending} onClick={close}>
              {tk('back')}
            </Button>
            {outdated ? (
              <Button onClick={() => void onReload().then(clear)}>{t('reload')}</Button>
            ) : (
              <Button
                variant={kind === 'cancel' ? 'destructive-solid' : 'primary'}
                loading={pending}
                onClick={() => void confirm()}
              >
                {tk('confirm')}
              </Button>
            )}
          </>
        }
      >
        <div ref={form} className="flex flex-col gap-4">
          {problem === null ? null : (
            <div role="alert">
              <Banner tone="critical">{errors(problem)}</Banner>
            </div>
          )}
          <dl className="m-0 flex flex-col gap-3">
            <div>
              <dt className="text-sm text-fg-muted">{tk('changes')}</dt>
              <dd className="m-0" data-testid="tax-changes">
                {kind === 'cancel' ? (
                  tk('effect', { before })
                ) : changes === null ? (
                  t('unreadable')
                ) : changes.length === 0 ? (
                  t('same', { before })
                ) : (
                  <>
                    <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
                      {changes.map((change) => (
                        <li key={change}>{change}</li>
                      ))}
                    </ul>
                    <p className="m-0 mt-1 text-sm text-fg-muted">
                      {t('nothing-else', { before })}
                    </p>
                  </>
                )}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-fg-muted">{tk('starts')}</dt>
              <dd className="m-0">
                {start}
                <p className="m-0 mt-1 text-sm text-fg-muted">{tk('orders')}</p>
              </dd>
            </div>
          </dl>
          <TextAreaField
            label={t('reason')}
            help={t('reason-help')}
            rows={3}
            value={reason}
            required
            autoComplete="off"
            error={
              wrong === 'long' || (tries > 0 && wrong !== null)
                ? t(`reason-${wrong}`, { min: REASON_MIN, max: REASON_MAX })
                : undefined
            }
            onChange={(event) => setReason(event.target.value)}
          />
          <p className="m-0 text-sm text-fg-muted">{t('code-note')}</p>
        </div>
      </Dialog>
      {dialog}
    </>
  );
}
