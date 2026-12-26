'use client';

import { Banner, Button, ConfirmAction, Dialog, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { dayAndTime } from '../shared/format.ts';
import type { EmailTask } from './emails-list.tsx';
import {
  canReset,
  canTest,
  EMAILS_PATH,
  MAX_TESTS,
  resetPath,
  type EmailRow,
  type TestAnswer,
  type TestOutcome,
} from './types.ts';

const NAMED = 10;
const bdi = (words: ReactNode) => <bdi>{words}</bdi>;

/** The rows a task is for: the ones it carries, or the chosen ones once they are read. */
function useTaskRows(task: EmailTask): readonly EmailRow[] | 'loading' | 'failed' {
  const { rows } = task;
  const [read, setRead] = useState<readonly EmailRow[] | 'loading' | 'failed'>(
    typeof rows === 'function' ? 'loading' : rows,
  );
  useEffect(() => {
    if (typeof rows !== 'function') return;
    let isGone = false;
    void rows().then((found) => {
      if (!isGone) setRead(found ?? 'failed');
    });
    return () => {
      isGone = true;
    };
  }, [rows]);
  return read;
}

function Names({ rows }: { readonly rows: readonly EmailRow[] }) {
  const t = useTranslations('emails.dialog');
  return (
    <>
      <ul className="m-0 list-disc ps-5 text-sm">
        {rows.slice(0, NAMED).map(({ id, name, sentWhen, state }) => (
          <li key={id} className="wrap-anywhere">
            <bdi>{name}</bdi>
            {/* Two states of an email share its name. */}
            {state === null ? null : (
              <span className="block text-fg-muted">
                {t.rich('sent', { when: sentWhen, name: bdi })}
              </span>
            )}
          </li>
        ))}
      </ul>
      {rows.length > NAMED ? (
        <p className="m-0 text-sm text-fg-muted">{t('more', { count: rows.length - NAMED })}</p>
      ) : null}
    </>
  );
}

const signedOut = ({ status }: ApiFailure) => status === 401;

/** What the dialog says when a request is refused; the API's own codes stay out of sight. */
const problemOf = ({ code, status }: ApiFailure): 'no-address' | 'denied' | 'changed' | 'failed' =>
  code === 'notifications.mail-text-test-no-address'
    ? 'no-address'
    : code === 'notifications.conflict'
      ? 'changed'
      : status === 403
        ? 'denied'
        : 'failed';

export interface EmailTaskDialogProps {
  readonly task: EmailTask;
  readonly csrfToken: string;
  readonly onClose: () => void;
}

/**
 * Sends tests of the chosen emails to the admin's own address, which the server knows: the request names
 * emails only. When all of them left, a short message is enough; otherwise the dialog says what became of
 * each.
 */
export function TestEmailsDialog({
  task,
  csrfToken,
  address,
  zone,
  onClose,
}: EmailTaskDialogProps & {
  /** The signed-in admin's address, to show where the tests go. */
  readonly address: string;
  readonly zone: string;
}) {
  const t = useTranslations('emails.test');
  const td = useTranslations('emails.dialog');
  const locale = useLocale();
  const rows = useTaskRows(task);
  const [isSending, setSending] = useState(false);
  const [problem, setProblem] = useState<ReturnType<typeof problemOf> | null>(null);
  const [answer, setAnswer] = useState<TestAnswer | null>(null);
  const busy = useRef(false);
  const first = useRef<HTMLButtonElement>(null);
  const isRead = typeof rows !== 'string';
  const ready = isRead ? rows.filter(canTest) : [];
  const isTooMany = ready.length > MAX_TESTS;
  const canSend = ready.length > 0 && !isTooMany;

  async function send() {
    if (busy.current) return;
    busy.current = true;
    setSending(true);
    setProblem(null);
    const sent = await callApi<TestAnswer>(
      'POST',
      `${EMAILS_PATH}/test`,
      { mails: ready.map(({ mail, state }) => ({ mail, state })) },
      csrfToken,
    );
    busy.current = false;
    setSending(false);
    if (!sent.ok) {
      if (signedOut(sent.failure)) return window.location.assign('/session-ended');
      return setProblem(problemOf(sent.failure));
    }
    const { mails } = sent.body;
    if (mails.every(({ outcome }) => outcome === 'sent')) {
      toast.success(t('done', { count: mails.length, address }));
      return onClose();
    }
    setAnswer(sent.body);
  }

  const rowOf = ({ mail, state }: { readonly mail: string; readonly state: string | null }) =>
    ready.find((row) => row.mail === mail && row.state === state);
  const outcomeText = (outcome: TestOutcome): string => t(`outcome.${outcome}`);
  const retry = answer?.retryAt == null ? null : dayAndTime(answer.retryAt, locale, zone, true);

  return (
    <Dialog
      open
      initialFocus={first}
      title={t('title', { count: isRead ? ready.length : 1 })}
      onClose={() => (isSending ? undefined : onClose())}
      actions={
        answer !== null || (isRead && !canSend) || rows === 'failed' ? (
          <Button ref={first} onClick={onClose}>
            {td('close')}
          </Button>
        ) : (
          <>
            <Button ref={first} variant="secondary" disabled={isSending} onClick={onClose}>
              {td('cancel')}
            </Button>
            <Button loading={isSending} disabled={!canSend} onClick={() => void send()}>
              {t('send', { count: ready.length })}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {rows === 'loading' ? <p className="m-0 text-fg-muted">{td('loading')}</p> : null}
        {rows === 'failed' ? <Banner tone="critical">{td('unread')}</Banner> : null}
        {isTooMany ? (
          <Banner tone="attention">{t('too-many', { count: ready.length, max: MAX_TESTS })}</Banner>
        ) : null}
        {isRead && ready.length === 0 ? <Banner tone="info">{t('none')}</Banner> : null}
        {problem === null ? null : (
          <Banner tone="critical">
            {problem === 'no-address' ? t('no-address') : td(`problem.${problem}`)}
          </Banner>
        )}
        {answer === null && canSend ? (
          <>
            <p className="m-0">{t.rich('body', { address, name: bdi })}</p>
            <Names rows={ready} />
            {isRead && rows.length > ready.length ? (
              <p className="m-0 text-sm text-fg-muted">
                {t('left-out', { count: rows.length - ready.length })}
              </p>
            ) : null}
            <p className="m-0 text-sm text-fg-muted">{t('limit')}</p>
          </>
        ) : null}
        {answer === null ? null : (
          <>
            <Banner tone="attention">
              {t('some', {
                sent: answer.mails.filter(({ outcome }) => outcome === 'sent').length,
                all: answer.mails.length,
              })}
              {retry === null ? null : ` ${t('retry', { day: retry.day, time: retry.time })}`}
            </Banner>
            <ul className="m-0 flex list-none flex-col gap-2 p-0">
              {answer.mails.map((each) => {
                const row = rowOf(each);
                return (
                  <li key={row?.id ?? each.mail} className="flex flex-col wrap-anywhere">
                    <bdi className="font-semibold">{row?.name ?? each.mail}</bdi>
                    <span className="text-sm text-fg-muted">{outcomeText(each.outcome)}</span>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}

interface ResetResult {
  readonly done: number;
  readonly failed: readonly { readonly row: EmailRow; readonly why: 'changed' | 'other' }[];
}

/**
 * Takes the chosen emails back to their default: the default becomes the draft of one with an edited text,
 * and the draft of one without goes. What is sent does not change here. Each email is its own request with the
 * version that was read, so one that somebody changed meanwhile stays as it is and is named.
 */
export function ResetEmailsDialog({
  task,
  csrfToken,
  onClose,
  onChanged,
}: EmailTaskDialogProps & {
  /** Some drafts changed: the list is read again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('emails.reset');
  const td = useTranslations('emails.dialog');
  const rows = useTaskRows(task);
  const [isRunning, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ResetResult | null>(null);
  const busy = useRef(false);
  const close = useRef<HTMLButtonElement>(null);
  const isRead = typeof rows !== 'string';
  const chosen = isRead ? rows.filter(canReset) : [];

  async function run() {
    if (busy.current) return;
    busy.current = true;
    setRunning(true);
    setError(null);
    let done = 0;
    const failed: ResetResult['failed'][number][] = [];
    for (const row of chosen) {
      const saved = await callApi(
        'POST',
        resetPath(row),
        { state: row.state, expectedVersion: row.version },
        csrfToken,
      );
      if (saved.ok) done += 1;
      else if (signedOut(saved.failure)) return window.location.assign('/session-ended');
      else {
        const why = problemOf(saved.failure);
        if (why === 'denied') {
          setError(td('problem.denied'));
          break;
        }
        failed.push({ row, why: why === 'changed' ? 'changed' : 'other' });
      }
    }
    busy.current = false;
    setRunning(false);
    if (done > 0 || failed.length > 0) onChanged();
    if (failed.length > 0) setResult({ done, failed });
    else if (done === chosen.length) {
      toast.success(t('done', { count: done }));
      onClose();
    }
  }

  if (result !== null || rows === 'loading' || rows === 'failed' || chosen.length === 0) {
    return (
      <Dialog
        open
        initialFocus={close}
        title={t('title-none')}
        onClose={onClose}
        actions={
          <Button ref={close} onClick={onClose}>
            {td('close')}
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          {rows === 'loading' ? <p className="m-0 text-fg-muted">{td('loading')}</p> : null}
          {rows === 'failed' ? <Banner tone="critical">{td('unread')}</Banner> : null}
          {isRead && result === null ? <Banner tone="info">{t('none')}</Banner> : null}
          {result === null ? null : (
            <>
              <Banner tone="attention">
                {t('some', { done: result.done, all: result.done + result.failed.length })}
              </Banner>
              <ul className="m-0 flex list-none flex-col gap-2 p-0">
                {result.failed.map(({ row, why }) => (
                  <li key={row.id} className="flex flex-col wrap-anywhere">
                    <bdi className="font-semibold">{row.name}</bdi>
                    <span className="text-sm text-fg-muted">{t(`why.${why}`)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </Dialog>
    );
  }
  const only = chosen.length === 1 ? chosen[0] : undefined;
  const hasDrafts = chosen.some(({ hasDraft }) => hasDraft);
  const hasEdited = chosen.some(({ isEdited }) => isEdited);
  return (
    <ConfirmAction
      open
      level={2}
      title={
        only === undefined
          ? t('title-many', { count: chosen.length })
          : t('title', { name: only.name })
      }
      body={
        <div className="flex flex-col gap-3">
          {hasEdited ? <p className="m-0">{t('body')}</p> : null}
          {hasDrafts ? <p className="m-0">{t('drafts-lost', { count: chosen.length })}</p> : null}
          {only === undefined ? <Names rows={chosen} /> : null}
          {isRead && rows.length > chosen.length ? (
            <p className="m-0 text-sm text-fg-muted">
              {t('left-out', { count: rows.length - chosen.length })}
            </p>
          ) : null}
        </div>
      }
      rowName=""
      confirmLabel={t('confirm')}
      cancelLabel={td('cancel')}
      pending={isRunning}
      error={error}
      onConfirm={() => void run()}
      onCancel={onClose}
    />
  );
}
