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

/**
 * Gives focus back to what opened the task once it is over. A dialog does so by itself, but the reset shows one
 * dialog after another, and the later ones do not know the button in the list.
 */
function useFocusBack(): void {
  const [opener] = useState(() =>
    typeof document === 'undefined' ? null : document.activeElement,
  );
  useEffect(
    () => () => {
      setTimeout(() => {
        if (document.activeElement === document.body && opener instanceof HTMLElement) {
          opener.focus();
        }
      }, 0);
    },
    [opener],
  );
}

/** An email by its name, and by when it is sent where two states of it share the name. */
function EmailName({ row, className }: { readonly row: EmailRow; readonly className?: string }) {
  const t = useTranslations('emails.dialog');
  return (
    <>
      <bdi className={className}>{row.name}</bdi>
      {row.state === null ? null : (
        <span className="block text-sm text-fg-muted">
          {t.rich('sent', { when: row.sentWhen, name: bdi })}
        </span>
      )}
    </>
  );
}

function Names({ rows }: { readonly rows: readonly EmailRow[] }) {
  const t = useTranslations('emails.dialog');
  return (
    <>
      <ul className="m-0 list-disc ps-5 text-sm">
        {rows.slice(0, NAMED).map((row) => (
          <li key={row.id} className="wrap-anywhere">
            <EmailName row={row} />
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
  note,
  onClose,
}: EmailTaskDialogProps & {
  /** The signed-in admin's address, to show where the tests go. */
  readonly address: string;
  readonly zone: string;
  /** Something to know before the test goes (words that are not saved yet). */
  readonly note?: string;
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
      title={
        answer !== null
          ? t('title-done')
          : !canSend
            ? t('title-none')
            : t('title', { count: ready.length })
      }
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
            {canSend ? (
              <Button loading={isSending} onClick={() => void send()}>
                {t('send', { count: ready.length })}
              </Button>
            ) : null}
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
            <p className="m-0">{t.rich('body', { count: ready.length, address, name: bdi })}</p>
            {note === undefined ? null : <Banner tone="attention">{note}</Banner>}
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
                    {row === undefined ? (
                      <bdi className="font-semibold">{each.mail}</bdi>
                    ) : (
                      <EmailName row={row} className="font-semibold" />
                    )}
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
  readonly failed: readonly {
    readonly row: EmailRow;
    readonly why: 'changed' | 'denied' | 'other';
  }[];
}

/**
 * Takes the chosen emails back to their default: the default becomes the draft of one with an edited text,
 * and the draft of one without goes. What is sent does not change here. Each email is its own request with the
 * version that was read, so one that somebody changed meanwhile stays as it is and is named.
 */
export function ResetEmailsDialog({
  task,
  csrfToken,
  isEditingOn,
  onClose,
  onChanged,
}: EmailTaskDialogProps & {
  /** Off: a draft cannot be published. */
  readonly isEditingOn: boolean;
  /** Some drafts changed: the list is read again. */
  readonly onChanged: () => void;
}) {
  useFocusBack();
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
    for (const [at, row] of chosen.entries()) {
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
          // Nothing happened yet: the question stays. Otherwise the result names every email left as it was.
          if (at === 0) setError(td('problem.denied'));
          else failed.push(...chosen.slice(at).map((left) => ({ row: left, why }) as const));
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
                    <EmailName row={row} className="font-semibold" />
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
  const edited = chosen.filter(({ isEdited }) => isEdited);
  const replaced = edited.filter(({ hasDraft }) => hasDraft).length;
  const dropped = chosen.length - edited.length;
  const said = (kind: 'edited' | 'replaced' | 'draft', count: number) =>
    count === 0 ? null : (
      <p className="m-0">{only === undefined ? t(`${kind}-many`, { count }) : t(`${kind}-one`)}</p>
    );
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
          {only === undefined || only.state === null ? null : (
            <p className="m-0 text-fg-muted">
              {td.rich('sent', { when: only.sentWhen, name: bdi })}
            </p>
          )}
          {said('edited', edited.length)}
          {said('replaced', replaced)}
          {said('draft', dropped)}
          {isEditingOn || edited.length === 0 ? null : <p className="m-0">{t('publishing-off')}</p>}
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
