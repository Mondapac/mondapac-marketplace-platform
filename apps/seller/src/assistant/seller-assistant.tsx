'use client';

import { Button, Icon, TopbarIconButton, useHelpOptional } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { callApi } from '../api/client.ts';
import {
  ASSISTANT_MESSAGES_PATH,
  ASSISTANT_PATH,
  BULK_EDITS_PATH,
  bulkEditHref,
  MESSAGE_MAX,
  assistantOnPage,
  messagesLeft,
  newConversationId,
  noticeKey,
  sendable,
  showsToday,
  stateAfterFailure,
  todayRows,
  TODAY_PATH,
  type TodayBody,
  type AssistantReply,
  type AssistantState,
  type AssistantStatus,
  type AssistantUsage,
  type BulkEditCardBody,
  type BulkEditConfirmBody,
  type ChatLine,
} from './assistant-logic.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

// The seller assistant panel (seller assistant design 4 and 8, phase 0 PR 2): a round icon-only
// "Assistant" button beside Help on the Products, Offers, Add offer and Offer pages, and a side
// panel with questions and answers. The assistant only explains: it changes nothing, and every
// answer is plain text the server has checked. Help and the assistant never stay open together.

interface AssistantPanelState {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  /** Closes the panel and gives focus back to the button. */
  readonly close: () => void;
  readonly trigger: RefObject<HTMLButtonElement | null>;
  readonly panelId: string;
  /** False on a page the assistant is not on: no button, no panel. */
  readonly onPage: boolean;
}

const AssistantContext = createContext<AssistantPanelState | null>(null);

function useAssistantPanel(): AssistantPanelState {
  const state = useContext(AssistantContext);
  if (state === null) throw new Error('Assistant components need a SellerAssistantProvider.');
  return state;
}

/** Ctrl+J (Cmd+J on a Mac) opens and closes the panel; Escape closes it. */
export function isToggleKey(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
) {
  return (
    (event.key === 'j' || event.key === 'J') &&
    (event.ctrlKey || event.metaKey) &&
    !event.altKey &&
    !event.shiftKey
  );
}

/**
 * Holds whether the panel is open. Put it inside the Help provider: opening the assistant closes
 * Help, and Help opening closes the assistant.
 */
export function SellerAssistantProvider({
  children,
  enabled,
}: {
  readonly children: ReactNode;
  /** The member may use the assistant (approved seller, permission held). */
  readonly enabled: boolean;
}) {
  const pathname = usePathname();
  const onPage = enabled && assistantOnPage(pathname);
  const [open, setOpenState] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const help = useHelpOptional();
  const helpOpen = help?.open ?? false;
  const setHelpOpen = help?.setOpen;
  const panelId = 'seller-assistant-panel';

  const setOpen = useCallback(
    (next: boolean) => {
      if (next) setHelpOpen?.(false);
      setOpenState(next);
    },
    [setHelpOpen],
  );
  const close = useCallback(() => {
    setOpenState(false);
    trigger.current?.focus();
  }, []);

  useEffect(() => {
    if (helpOpen) setOpenState(false);
  }, [helpOpen]);
  useEffect(() => {
    if (!onPage) setOpenState(false);
  }, [onPage]);

  useEffect(() => {
    if (!onPage) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (isToggleKey(event)) {
        event.preventDefault();
        if (open) close();
        else setOpen(true);
        return;
      }
      if (event.key === 'Escape' && open) {
        if (event.target instanceof Element && event.target.closest('dialog') !== null) return;
        close();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onPage, open, close, setOpen]);

  const value = useMemo(
    () => ({ open, setOpen, close, trigger, panelId, onPage }),
    [open, setOpen, close, onPage],
  );
  return <AssistantContext.Provider value={value}>{children}</AssistantContext.Provider>;
}

/** The round "Assistant" button in the top bar, beside Help. */
export function SellerAssistantButton() {
  const t = useTranslations('assistant');
  const { open, setOpen, trigger, panelId, onPage } = useAssistantPanel();
  if (!onPage) return null;
  return (
    <TopbarIconButton
      ref={trigger}
      label={t('button')}
      aria-expanded={open}
      aria-pressed={open}
      aria-controls={open ? panelId : undefined}
      aria-keyshortcuts="Control+J"
      onClick={() => setOpen(!open)}
    >
      <Icon name="sparkles" />
    </TopbarIconButton>
  );
}

type Load =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly status: AssistantStatus };

const TODAY_ROWS_FIRST = 3;

type TodayLoad =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ready'; readonly body: TodayBody };

/**
 * The Today card at the top of the panel (design section 7): fixed counts the server read from the
 * seller's own Offers and stock, one line each, only for what needs the seller. No model writes
 * them and nothing here changes an Offer. A failed read leaves the panel working.
 */
export function TodayCard({
  show,
  load,
  onRetry,
}: {
  readonly show: boolean;
  readonly load: TodayLoad;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('assistant.today');
  const titleId = useId();
  const [all, setAll] = useState(false);
  if (!show) return null;
  const every = load.kind === 'ready' ? todayRows(load.body) : [];
  // Three rows first: on a phone the panel is short, and a longer card would hide its own end.
  const rows = all ? every : every.slice(0, TODAY_ROWS_FIRST);
  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-2 rounded-md border border-line p-3"
    >
      <h3 id={titleId} className="text-sm font-semibold">
        {t('title')}
      </h3>
      {load.kind === 'loading' ? (
        <p role="status" className="text-sm text-fg-secondary">
          {t('loading')}
        </p>
      ) : load.kind === 'failed' ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p className="text-fg-secondary">{t('failed')}</p>
          <Button variant="quiet" size="sm" onClick={onRetry}>
            {t('retry')}
          </Button>
        </div>
      ) : every.length === 0 ? (
        <p className="text-sm text-fg-secondary">{t('nothing')}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-sm">
          {rows.map((row) => {
            const text = row.capped
              ? t(`row-capped.${row.key as 'out-of-stock' | 'low-stock' | 'badge-paused'}`, {
                  count: row.count,
                })
              : t(`row.${row.key}`, { count: row.count });
            return (
              <li key={row.key}>
                {row.href === null ? (
                  text
                ) : (
                  <Link
                    href={row.href}
                    className="text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    {text}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {every.length > TODAY_ROWS_FIRST ? (
        <Button
          className="self-start"
          variant="quiet"
          size="sm"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? t('show-fewer') : t('show-more', { count: every.length - TODAY_ROWS_FIRST })}
        </Button>
      ) : null}
    </section>
  );
}

/** The side panel: the state the server reports, the conversation and the message box. */
export function SellerAssistantPanel({
  csrfToken,
  supportEmail,
}: {
  readonly csrfToken: string;
  readonly supportEmail: string | null;
}) {
  const { open, close, panelId, onPage } = useAssistantPanel();
  const t = useTranslations('assistant');
  const titleId = useId();
  const inputId = useId();
  const panel = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [lines, setLines] = useState<readonly ChatLine[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const conversation = useRef<string>('');
  const [today, setToday] = useState<TodayLoad>({ kind: 'loading' });

  const loadToday = useCallback(async () => {
    setToday({ kind: 'loading' });
    const answer = await callApi<TodayBody>('GET', TODAY_PATH);
    setToday(answer.ok ? { kind: 'ready', body: answer.body } : { kind: 'failed' });
  }, []);

  const refresh = useCallback(async () => {
    setLoad({ kind: 'loading' });
    const answer = await callApi<AssistantStatus>('GET', ASSISTANT_PATH);
    if (answer.ok) setLoad({ kind: 'ready', status: answer.body });
    else {
      const next = stateAfterFailure(answer.failure.code);
      setLoad(
        next === null
          ? { kind: 'failed' }
          : {
              kind: 'ready',
              status: { state: next, usage: null, features: [], retentionDays: null },
            },
      );
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    if (conversation.current === '') conversation.current = newConversationId();
    void refresh();
    panel.current?.focus();
  }, [open, refresh]);

  // The Today card is read once each time the panel opens and the plan has the feature.
  const askToday = open && load.kind === 'ready' && showsToday(load.status) && lines.length === 0;
  useEffect(() => {
    if (askToday) void loadToday();
  }, [askToday, loadToday]);

  const setState = (state: AssistantState, usage?: AssistantUsage) =>
    setLoad((current) =>
      current.kind !== 'ready'
        ? current
        : {
            kind: 'ready',
            status: { ...current.status, state, usage: usage ?? current.status.usage },
          },
    );

  const send = async (text: string) => {
    const message = sendable(text);
    if (message === null || sending) return;
    setSending(true);
    setError(null);
    setLines((current) => [...current, { role: 'seller', text: message }]);
    setDraft('');
    const answer = await callApi<AssistantReply>(
      'POST',
      ASSISTANT_MESSAGES_PATH,
      { conversationId: conversation.current, text: message },
      csrfToken,
    );
    setSending(false);
    if (answer.ok) {
      const reply = answer.body;
      setLines((current) => [
        ...current,
        {
          role: 'assistant',
          sentences: reply.sentences,
          notices: reply.notices,
          changeSet: reply.changeSet ?? null,
          confirm: reply.confirmBulkEdit ?? null,
        },
      ]);
      setState(messagesLeft(reply.usage) === 0 ? 'limit-reached' : 'available', reply.usage);
      input.current?.focus();
      return;
    }
    const code = answer.failure.code;
    const next = stateAfterFailure(code);
    if (next !== null) setState(next);
    else if (code === 'assistant.conversation-full') {
      conversation.current = newConversationId();
      setError(t('error.conversation-full'));
    } else if (code === 'request.throttled') setError(t('error.throttled'));
    else setError(t('error.general'));
  };

  /** The seller's own Continue on a large bulk edit: no model, the card goes back as it came. */
  const continueBulkEdit = async (index: number, confirm: BulkEditConfirmBody) => {
    const answer = await callApi<BulkEditCardBody>(
      'POST',
      BULK_EDITS_PATH,
      {
        conversationId: conversation.current,
        text: confirm.search.text,
        status: confirm.search.status,
        change: confirm.change,
        offers: confirm.offers,
      },
      csrfToken,
    );
    if (!answer.ok) return answer.failure.code;
    const card = answer.body;
    setLines((current) =>
      current.map((line, at) =>
        at === index && line.role === 'assistant'
          ? { ...line, changeSet: card, confirm: null }
          : line,
      ),
    );
    return null;
  };

  const startOver = () => {
    conversation.current = newConversationId();
    setLines([]);
    setError(null);
    input.current?.focus();
  };

  if (!onPage || !open) return null;

  const status = load.kind === 'ready' ? load.status : null;
  const usage = status?.usage ?? null;
  const takesMessages = status?.state === 'available';

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void send(draft);
  };

  return (
    <aside
      ref={panel}
      id={panelId}
      role="dialog"
      aria-modal="false"
      aria-labelledby={titleId}
      tabIndex={-1}
      className="fixed inset-x-0 bottom-0 z-40 flex h-[75dvh] flex-col border-t border-line bg-surface text-fg shadow-(--mp-shadow-elevation-floating) focus:outline-none sm:inset-x-auto sm:inset-y-0 sm:end-0 sm:h-auto sm:w-90 sm:border-s sm:border-t-0 md:top-(--mp-size-topbar) md:z-20"
    >
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Icon name="sparkles" />
        <h2 id={titleId} className="min-w-0 flex-1 text-lg font-semibold">
          {t('title')}
        </h2>
        {lines.length === 0 ? null : (
          <Button variant="quiet" size="sm" onClick={startOver}>
            {t('new-chat')}
          </Button>
        )}
        <button
          type="button"
          aria-label={t('close')}
          onClick={close}
          className="flex size-11 shrink-0 items-center justify-center rounded-md text-fg-secondary hover:bg-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-focus"
        >
          <Icon name="x" />
        </button>
      </div>

      {usage === null || status?.state === 'not-in-plan' ? null : (
        <p className="border-b border-line px-4 py-2 text-sm text-fg-secondary">
          {t('usage', { left: messagesLeft(usage), total: usage.messagesPerMonth })}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 py-4">
        {load.kind === 'loading' ? (
          <p className="text-sm text-fg-secondary">{t('loading')}</p>
        ) : load.kind === 'failed' ? (
          <StateNote title={t('state.failed.title')} text={t('state.failed.text')}>
            <Button variant="secondary" size="sm" onClick={() => void refresh()}>
              {t('state.failed.retry')}
            </Button>
          </StateNote>
        ) : (
          <TodayCard show={askToday} load={today} onRetry={() => void loadToday()} />
        )}
        {load.kind !== 'ready' ? null : (
          <StateBody
            status={load.status}
            supportEmail={supportEmail}
            lines={lines}
            onPrompt={(text) => void send(text)}
            onContinue={continueBulkEdit}
            sending={sending}
          />
        )}
        {error === null ? null : (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>

      {takesMessages &&
      load.kind !== 'loading' &&
      load.kind !== 'failed' &&
      load.status.features.includes('price-list') ? (
        <p className="border-t border-line px-4 py-2 text-sm">
          <Link
            href="/offers/price-list"
            className="text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
          >
            {t('price-list-link')}
          </Link>
        </p>
      ) : null}

      {takesMessages ? (
        <form onSubmit={onSubmit} className="flex flex-col gap-2 border-t border-line px-4 py-3">
          <label htmlFor={inputId} className="sr-only">
            {t('input-label')}
          </label>
          <textarea
            ref={input}
            id={inputId}
            value={draft}
            rows={2}
            maxLength={MESSAGE_MAX}
            placeholder={t('placeholder')}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send(draft);
              }
            }}
            className="w-full resize-none rounded-md border border-line bg-surface px-3 py-2 text-sm text-fg focus-visible:outline-2 focus-visible:outline-focus"
          />
          <div className="flex justify-end">
            <Button
              type="submit"
              size="sm"
              loading={sending}
              loadingLabel={t('sending')}
              softDisabled={sendable(draft) === null}
            >
              {t('send')}
            </Button>
          </div>
        </form>
      ) : null}
      <p className="border-t border-line px-4 py-2 text-xs text-fg-secondary">{t('footer')}</p>
    </aside>
  );
}

function StateNote({
  title,
  text,
  children,
}: {
  readonly title: string;
  readonly text: string;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line p-3">
      <p className="text-sm font-semibold">{title}</p>
      <p className="text-sm text-fg-secondary">{text}</p>
      {children}
    </div>
  );
}

const QUICK_PROMPTS = ['why-not-live', 'you-receive', 'add-badge'] as const;

/** A prepared bulk edit: what it holds (counts only) and the way to its review page. */
function BulkEditReady({ card }: { readonly card: BulkEditCardBody }) {
  const t = useTranslations('assistant.bulk-edit');
  const left = card.skipped + card.withheld + card.outOfRange;
  return (
    <div className="flex flex-col gap-2 rounded-md border border-kpi-violet-bg bg-surface px-3 py-2">
      <p className="font-medium">
        <span aria-hidden="true">✦ </span>
        {t(`ready-${card.field}`, { rows: card.rows, offers: card.offers })}
      </p>
      {left > 0 ? <p className="text-fg-secondary">{t('left-out', { count: left })}</p> : null}
      <p className="text-fg-secondary">{t('nothing-saved')}</p>
      <Link
        href={bulkEditHref(card.changeSetId)}
        className="self-start text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
      >
        {t('review')}
      </Link>
    </div>
  );
}

/** "This changes 350 offers. Continue?": only the seller's own press prepares it. */
function BulkEditContinue({
  confirm,
  onContinue,
}: {
  readonly confirm: BulkEditConfirmBody;
  readonly onContinue: (confirm: BulkEditConfirmBody) => Promise<string | null>;
}) {
  const t = useTranslations('assistant.bulk-edit');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const press = async () => {
    if (busy) return;
    setBusy(true);
    setFailed(null);
    const code = await onContinue(confirm);
    setBusy(false);
    if (code !== null) setFailed(code);
  };
  return (
    <div className="flex flex-col gap-2 rounded-md border border-line bg-surface px-3 py-2">
      <p className="font-medium">{t('confirm', { offers: confirm.offers })}</p>
      <p className="text-fg-secondary">{t('nothing-saved')}</p>
      <Button variant="secondary" size="sm" disabled={busy} onClick={() => void press()}>
        {busy ? t('preparing') : t('continue')}
      </Button>
      {failed === null ? null : (
        <p role="alert" className="text-danger">
          {t(`refused.${bulkEditRefusalKey(failed)}`)}
        </p>
      )}
    </div>
  );
}

/** The words a refused Continue shows; the codes the panel has no words for share one. */
export function bulkEditRefusalKey(code: string): string {
  switch (code) {
    case 'assistant.bulk-edit-no-offers':
    case 'assistant.bulk-edit-too-many-offers':
    case 'assistant.bulk-edit-nothing-to-change':
    case 'assistant.change-set-limit':
    case 'assistant.change-set-empty':
    case 'assistant.bulk-edit-offers-changed':
    case 'request.throttled':
    case 'access.denied':
      return code.replace(/\./g, '-');
    default:
      return 'other';
  }
}

function StateBody({
  status,
  supportEmail,
  lines,
  onPrompt,
  onContinue,
  sending,
}: {
  readonly status: AssistantStatus;
  readonly supportEmail: string | null;
  readonly lines: readonly ChatLine[];
  readonly onPrompt: (text: string) => void;
  /** Continues a large bulk edit; resolves to a refusal code, or null when it was prepared. */
  readonly onContinue: (index: number, confirm: BulkEditConfirmBody) => Promise<string | null>;
  readonly sending: boolean;
}) {
  const t = useTranslations('assistant');
  const format = usePanelFormat();
  // The reset day is a calendar date: shown as written, never moved by a time zone.
  const resetsOn =
    status.usage === null
      ? ''
      : format.dateTime(new Date(`${status.usage.resetsOn}T00:00:00Z`), {
          dateStyle: 'long',
          timeZone: 'UTC',
        });
  const contact =
    supportEmail === null ? null : (
      <a
        href={`mailto:${supportEmail}`}
        className="text-sm text-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus"
      >
        {t('contact-us')}
      </a>
    );
  const conversation = (
    <ol aria-live="polite" aria-label={t('conversation')} className="flex flex-col gap-3">
      {lines.map((line, index) =>
        line.role === 'seller' ? (
          <li key={index} className="self-end rounded-md bg-muted px-3 py-2 text-sm">
            <span className="sr-only">{t('you')}: </span>
            {line.text}
          </li>
        ) : (
          <li key={index} className="flex flex-col gap-1 text-sm">
            <span className="sr-only">{t('title')}: </span>
            {line.sentences.length === 0 ? null : <p>{line.sentences.join(' ')}</p>}
            {line.notices.map((notice) => (
              <p key={notice} className="text-fg-secondary">
                {t(`notice.${noticeKey(notice)}`)}
              </p>
            ))}
            {line.changeSet ? <BulkEditReady card={line.changeSet} /> : null}
            {line.confirm ? (
              <BulkEditContinue
                confirm={line.confirm}
                onContinue={(confirm) => onContinue(index, confirm)}
              />
            ) : null}
          </li>
        ),
      )}
      {sending ? <li className="text-sm text-fg-secondary">{t('thinking')}</li> : null}
    </ol>
  );
  switch (status.state) {
    case 'off':
      return <StateNote title={t('state.off.title')} text={t('state.off.text')} />;
    case 'not-in-plan':
      return (
        <StateNote title={t('state.not-in-plan.title')} text={t('state.not-in-plan.text')}>
          {contact}
        </StateNote>
      );
    case 'paused':
      return (
        <>
          {conversation}
          <StateNote title={t('state.paused.title')} text={t('state.paused.text')} />
        </>
      );
    case 'limit-reached':
      return (
        <>
          {conversation}
          <StateNote
            title={t('state.limit-reached.title')}
            text={t('state.limit-reached.text', { date: resetsOn })}
          >
            {contact}
          </StateNote>
        </>
      );
    case 'available':
      return lines.length > 0 ? (
        conversation
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-fg-secondary">{t('empty')}</p>
          <ul className="flex flex-wrap gap-2" aria-label={t('suggestions')}>
            {QUICK_PROMPTS.map((key) => (
              <li key={key}>
                <Button variant="secondary" size="sm" onClick={() => onPrompt(t(`prompt.${key}`))}>
                  {t(`prompt.${key}`)}
                </Button>
              </li>
            ))}
          </ul>
          {conversation}
        </div>
      );
  }
}
