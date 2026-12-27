'use client';

import {
  Badge,
  Button,
  ConfirmAction,
  Dialog,
  SettingsSection,
  toast,
  type BadgeProps,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { blockedText, isOutdated } from './errors.ts';
import { OwnRegistrationDecision } from './own-registration-decision.tsx';
import { OwnRegistrationDrawer } from './own-registration-drawer.tsx';
import {
  OWN_PATH,
  OWN_SECTION_ID,
  type OwnPeriod,
  type OwnRead,
  type OwnRegistrations,
  type OwnStatus,
} from './own-registration-types.ts';
import { useOwnWords } from './use-own-words.ts';
import { useTaxCall } from './use-tax-call.ts';

const TONES: Readonly<Record<OwnStatus, BadgeProps['tone']>> = {
  unknown: 'attention',
  registered: 'success',
  'not-registered': 'info',
};

/** The dialog that is open; `corrects` is the recorded period a new row replaces. */
export type OwnOpen =
  | { readonly kind: 'prepare'; readonly corrects: OwnPeriod | null }
  | { readonly kind: 'record' | 'discard' }
  | { readonly kind: 'withdraw'; readonly id: string };

/**
 * Whether Mondapac itself is registered for GST (ADR-0073 decision 6; tax section PR 1.8): the status
 * now, the prepared change, and the recorded days it changed on. Before the first one it is unknown,
 * and is never shown as "not registered".
 */
export function OwnRegistrationSection({
  read,
  canManage,
  loading,
  onOpen,
  onReload,
}: {
  readonly read: OwnRead;
  readonly canManage: boolean;
  readonly loading: boolean;
  readonly onOpen: (open: OwnOpen) => void;
  readonly onReload: () => void;
}) {
  const t = useTranslations('tax-settings.own');
  const errors = useTranslations('tax.error');
  const { dayText, stepText, nameOf } = useOwnWords();

  const body = (own: OwnRegistrations) => {
    const { draft, periods, history, status } = own;
    const first = periods.at(-1);
    const inForce = periods.find(({ id }) => id === own.inForceId);
    return (
      <>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-b border-line-row px-5 py-4 last:border-b-0">
          <div className="min-w-0 flex-1 basis-60" data-testid="tax-own-status">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="m-0 text-sm font-medium text-fg">{t('now')}</h3>
              <Badge tone={TONES[status]}>{t(`status.${status}`)}</Badge>
            </div>
            <p className="m-0 text-sm text-fg-muted">
              {inForce !== undefined
                ? t('since', { day: dayText(inForce.startsOn) })
                : first === undefined
                  ? t('unknown-about')
                  : t('unknown-until', { day: dayText(first.startsOn) })}
            </p>
          </div>
          {canManage && draft === null ? (
            <Button variant="secondary" onClick={() => onOpen({ kind: 'prepare', corrects: null })}>
              {t(periods.length === 0 ? 'prepare-first' : 'prepare')}
            </Button>
          ) : null}
        </div>
        {draft === null ? null : (
          <div
            className="flex flex-col gap-3 border-b border-line-row px-5 py-4 last:border-b-0"
            data-testid="tax-own-draft"
          >
            <div className="flex flex-col gap-0.5 wrap-anywhere">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="m-0 text-sm font-medium text-fg">{nameOf(draft)}</h3>
                <Badge tone="attention">{t('prepared')}</Badge>
              </div>
              <p className="m-0 text-sm text-fg-muted">{stepText(draft.prepared)}</p>
              <p className="m-0 text-sm text-fg-muted">{t('prepared-about')}</p>
              {canManage && draft.blockedBy !== null ? (
                <p className="m-0 text-sm text-fg-muted">{errors(blockedText(draft.blockedBy))}</p>
              ) : null}
            </div>
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                {draft.blockedBy === null ? (
                  <Button onClick={() => onOpen({ kind: 'record' })}>{t('record-open')}</Button>
                ) : null}
                <Button variant="secondary" onClick={() => onOpen({ kind: 'discard' })}>
                  {t('discard-open')}
                </Button>
              </div>
            ) : null}
          </div>
        )}
        {periods.length === 0 ? null : (
          <ul className="m-0 list-none p-0" aria-label={t('periods')}>
            {periods.map((period, index) => (
              <li
                key={period.id}
                className="flex flex-wrap items-start gap-x-6 gap-y-3 border-b border-line-row px-5 py-4 last:border-b-0"
              >
                <div className="flex min-w-0 flex-1 basis-60 flex-col gap-0.5 wrap-anywhere">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="m-0 text-sm font-medium text-fg">{nameOf(period)}</h3>
                    {period.id === own.inForceId ? (
                      <Badge tone="success">{t('in-force')}</Badge>
                    ) : period.startsOn > own.today ? (
                      <Badge tone="info">{t('upcoming')}</Badge>
                    ) : null}
                  </div>
                  <p className="m-0 text-sm text-fg-muted">{stepText(period.recorded)}</p>
                  {period.recorded?.reason ? (
                    <p className="m-0 text-sm">
                      {t('reason-label')} <bdi>{period.recorded.reason}</bdi>
                    </p>
                  ) : null}
                  {canManage && index === 0 && draft === null && period.blockedBy !== null ? (
                    <p className="m-0 text-sm text-fg-muted">
                      {errors(blockedText(period.blockedBy))}
                    </p>
                  ) : null}
                </div>
                {canManage && draft === null ? (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="secondary"
                      aria-label={t('correct-label', { name: nameOf(period) })}
                      onClick={() => onOpen({ kind: 'prepare', corrects: period })}
                    >
                      {t('correct')}
                    </Button>
                    {/* Only the last one: the periods after it would lose their meaning. */}
                    {index === 0 && period.blockedBy === null ? (
                      <Button
                        variant="secondary"
                        aria-label={t('withdraw-label', { name: nameOf(period) })}
                        onClick={() => onOpen({ kind: 'withdraw', id: period.id })}
                      >
                        {t('withdraw-open')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {history.length === 0 ? null : (
          <details className="border-t border-line-row px-5 py-4">
            <summary className="cursor-pointer text-sm font-medium text-fg max-lg:py-3">
              {t('history', { count: history.length })}
            </summary>
            <ul className="m-0 mt-2 flex list-none flex-col gap-3 p-0 wrap-anywhere">
              {history.map((period) => (
                <li key={period.id} className="text-sm">
                  <span className="font-medium">{nameOf(period)}</span>{' '}
                  <Badge tone="neutral">{t(`ended.${period.status}`)}</Badge>
                  <p className="m-0 text-fg-muted">{stepText(period.ended)}</p>
                  {period.ended?.reason ? (
                    <p className="m-0">
                      {t('reason-label')} <bdi>{period.ended.reason}</bdi>
                    </p>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        )}
      </>
    );
  };

  return (
    <div
      id={OWN_SECTION_ID}
      role="group"
      aria-label={t('title')}
      tabIndex={-1}
      className="scroll-mt-20 outline-none"
    >
      <SettingsSection title={t('title')} description={t('about')}>
        {read === null || read === 'no-access' ? (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 px-5 py-4">
            <p className="m-0 flex-1 basis-60 text-sm text-fg-muted">
              {t(read === null ? 'unread' : 'no-access')}
            </p>
            {read === null ? (
              <Button variant="secondary" loading={loading} onClick={onReload}>
                {t('read-again')}
              </Button>
            ) : null}
          </div>
        ) : (
          body(read)
        )}
      </SettingsSection>
    </div>
  );
}

/** The row that was decided is gone, and with it the focus: it goes to the section. */
export function focusOwnSection(): void {
  setTimeout(() => document.getElementById(OWN_SECTION_ID)?.focus());
}

/** The dialog that is open for the registration; it stands outside the page's form. */
export function OwnRegistrationDialogs({
  open,
  own,
  csrfToken,
  onOpen,
  onReload,
}: {
  readonly open: OwnOpen | null;
  readonly own: OwnRegistrations;
  readonly csrfToken: string;
  readonly onOpen: (open: OwnOpen | null) => void;
  /** Reads the section again; false when that failed. */
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('tax-settings.own');
  /** Reasons typed so far, by period, kept while the page is open. */
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>({});
  const close = () => onOpen(null);
  if (open === null) return null;
  if (open.kind === 'prepare') {
    return (
      <OwnRegistrationDrawer
        own={own}
        corrects={open.corrects}
        csrfToken={csrfToken}
        onClose={close}
        onPrepared={() => void onReload().then((read) => onOpen(read ? { kind: 'record' } : null))}
        onReload={() => void onReload()}
      />
    );
  }
  const period =
    open.kind === 'withdraw'
      ? own.periods.find(({ id }, index) => id === open.id && index === 0)
      : own.draft;
  if (period === undefined || period === null) {
    return (
      <Dialog
        open
        title={t('moved-title')}
        onClose={close}
        actions={<Button onClick={close}>{t('moved-ok')}</Button>}
      >
        <p className="m-0">{t('moved-body')}</p>
      </Dialog>
    );
  }
  if (open.kind === 'discard') {
    return (
      <DiscardDialog
        period={period}
        csrfToken={csrfToken}
        onClose={close}
        onReload={onReload}
        onDone={focusOwnSection}
      />
    );
  }
  const key = `${open.kind}-${period.id}`;
  return (
    <OwnRegistrationDecision
      key={key}
      kind={open.kind}
      own={own}
      period={period}
      csrfToken={csrfToken}
      reason={reasons[key] ?? ''}
      onReason={(reason) => setReasons((all) => ({ ...all, [key]: reason }))}
      onClose={() => {
        close();
        // A prepared status comes from the drawer: the button that opened that one is gone.
        setTimeout(() => {
          if (document.activeElement === document.body) focusOwnSection();
        });
      }}
      onReload={onReload}
      onDone={focusOwnSection}
    />
  );
}

/** Discarding a prepared change asks first; it changed nothing yet, so no reason and no code. */
function DiscardDialog({
  period,
  csrfToken,
  onClose,
  onReload,
  onDone,
}: {
  readonly period: OwnPeriod;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
  readonly onDone: () => void;
}) {
  const t = useTranslations('tax-settings.own');
  const { errorOf, nameOf } = useOwnWords();
  const { send, pending, problem } = useTaxCall(csrfToken);

  async function discard() {
    const path = `${OWN_PATH}/${encodeURIComponent(period.id)}/discard`;
    if ((await send('POST', path, { version: period.version })) === null) return;
    onClose();
    toast.success(t('discard.done'));
    await onReload();
    onDone();
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('discard.title')}
      body={t('discard.body', { name: nameOf(period) })}
      rowName={nameOf(period)}
      confirmLabel={t('discard.confirm')}
      cancelLabel={t('discard.keep')}
      pending={pending}
      error={problem === null ? undefined : errorOf(problem)}
      onConfirm={() => void discard()}
      onCancel={() => {
        onClose();
        if (isOutdated(problem)) void onReload();
      }}
    />
  );
}
