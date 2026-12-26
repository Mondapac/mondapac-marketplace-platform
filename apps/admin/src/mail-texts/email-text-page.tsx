'use client';

import {
  ActionMenu,
  Badge,
  Banner,
  Button,
  Card,
  ConfirmAction,
  DataList,
  PageHeader,
  SettingsViewOnlyBanner,
  toast,
  useConfirm,
  useWidth,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { useWhoOf } from '../settings/last-changed.tsx';
import { FormSaveBar, useEditorLeaveGuard } from '../shared/form-save-bar.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import { TRANSLATION_EDIT_PERMISSION } from '../translations/types.ts';
import { CompareBanner, Comparison } from './comparison.tsx';
import { TestEmailsDialog } from './email-dialogs.tsx';
import { EmailFields, useProblemWords } from './email-fields.tsx';
import {
  EmailPreviewPane,
  EmailPreviewWindow,
  PreviewFailed,
  useEmailPreview,
} from './email-preview.tsx';
import { EmailHistoryPanel } from './history-panel.tsx';
import { PublishDialog } from './publish-dialog.tsx';
import {
  defaultText,
  emailTextPath,
  isSameText,
  NOTED_MAILS,
  publishBlock,
  sentText,
  startingText,
  tidyText,
  type EmailDraft,
  type EmailText,
} from './text-types.ts';
import {
  canReset,
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  EMAILS_PATH,
  resetPath,
  type EmailRow,
} from './types.ts';

/** The room the preview needs beside the fields, in px of the page's own width. */
const SIDE_BY_SIDE = 800;

const NO_NOTES = { problems: [], warnings: [] } as const;

/** Why nobody changes this email here, or why this admin does not. */
function reasonOf(email: EmailText, mayEdit: boolean) {
  if (email.editability === 'not-yet') return 'not-yet';
  if (email.editability === 'view-only') {
    if (email.recipient === 'admin' && email.topic === 'security') return 'admin-security';
    return email.topic === 'certificates' ? 'certificates' : 'fixed';
  }
  return mayEdit ? null : 'role';
}

const messageOf = ({ code, status }: ApiFailure) =>
  code === 'validation.failed' || status === 413
    ? 'too-long'
    : status === 403
      ? 'denied'
      : code === 'notifications.mail-text-not-editable'
        ? 'not-editable'
        : 'failed';

/**
 * Settings › Messages › Emails › one email (email texts plan PR 1.7): the open words as fields beside the
 * locked ones, checked while they are written, and the email as its reader gets it. What is saved, reset or
 * restored is a draft: what is sent changes with Publish only (PR 1.8).
 */
export function EmailTextPage({
  initial,
  permissionKeys,
  csrfToken,
  address,
  zone,
}: {
  readonly initial: EmailText;
  readonly permissionKeys: readonly string[];
  readonly csrfToken: string;
  /** The signed-in admin's own address: where the test goes. */
  readonly address: string;
  readonly zone: string;
}) {
  const t = useTranslations('emails.editor');
  const tl = useTranslations('emails.list');
  const tr = useTranslations('emails.reset');
  const locale = useLocale();
  const whoOf = useWhoOf();
  const wordsOf = useProblemWords();
  const [email, setEmail] = useState(initial);
  const [saved, setSaved] = useState(() => startingText(initial));
  const [text, setText] = useState(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<
    ReturnType<typeof messageOf> | 'changed' | 'not-published' | 'switched-off' | 'unknown' | null
  >(null);
  /** What somebody else saved while these words were written. */
  const [theirs, setTheirs] = useState<EmailText | null>(null);
  const [open, setOpen] = useState<'test' | 'discard' | 'reset' | 'publish' | 'preview' | null>(
    null,
  );
  const [isHistoryOpen, setHistoryOpen] = useState(false);
  /** The version of the history to take the words of, while the question stands. */
  const [restoring, setRestoring] = useState<number | null>(null);
  const busy = useRef(false);
  const { ask, dialog: confirmDialog } = useConfirm();
  const [box, width] = useWidth();

  // Save stands at the bottom of a long form, and what went wrong at its top.
  const trouble = useRef<HTMLDivElement>(null);
  const isNews = useRef(false);
  useEffect(() => {
    isNews.current = error !== null || theirs !== null;
  }, [error, theirs]);
  useEffect(() => {
    if (open !== null || !isNews.current) return;
    isNews.current = false;
    // After a dialog that closes has given the focus back.
    setTimeout(() => {
      trouble.current?.focus({ preventScroll: true });
      trouble.current?.scrollIntoView?.({ block: 'center' });
    }, 0);
  }, [open, error, theirs]);

  /** Where the focus goes when the button that had it is gone. */
  const words = useRef<HTMLDivElement>(null);
  const isLeaving = useRef(false);
  const goToText = () => {
    isLeaving.current = true;
  };
  useEffect(() => {
    if (!isLeaving.current) return;
    isLeaving.current = false;
    setTimeout(() => {
      if (document.activeElement === document.body) words.current?.focus({ preventScroll: true });
    }, 0);
  }, [email, theirs]);

  const mayEdit = permissionKeys.includes(EMAIL_TEXTS_EDIT);
  const canEdit = mayEdit && email.editability === 'editable';
  const why = reasonOf(email, mayEdit);
  const dirty = canEdit && !isSameText(text, saved);
  const hasPreview = email.editability !== 'not-yet';
  const isWide = width >= SIDE_BY_SIDE;
  const leave = useEditorLeaveGuard(dirty, email.name);
  const preview = useEmailPreview({
    email,
    source: canEdit ? 'written' : email.editability === 'editable' ? 'saved' : 'in-force',
    text: canEdit ? text : null,
    csrfToken,
  });
  const path = `${EMAILS_PATH}/${email.mail}/draft`;
  const mayPublish = permissionKeys.includes(EMAIL_TEXTS_PUBLISH);
  const block = publishBlock(email, dirty);
  const canPublish = mayPublish && email.editability === 'editable' && email.isEditingOn;
  const blockId = useId();

  const read = async () => {
    const found = await callApi<EmailText>('GET', emailTextPath(email.mail, email.state));
    return found.ok ? found.body : null;
  };

  /** Shows the email as it is stored now, in place of what was on the screen. */
  function show(now: EmailText) {
    setEmail(now);
    setSaved(startingText(now));
    setText(startingText(now));
    setTheirs(null);
  }

  /**
   * A refused publish of words that are in force all the same: the answer to an earlier try was lost, or
   * somebody else published these very words.
   */
  function isInForceAlready(now: EmailText) {
    // Without a newer revision nothing was published: the words were sent before this try already.
    if (now.revision <= email.revision || !isSameText(sentText(now), saved)) return false;
    goToText();
    show(now);
    toast.success(t(now.draft === null ? 'in-force' : 'in-force-new-draft'));
    return true;
  }

  /**
   * Somebody else changed the email first: their version is read, and words of this screen that are not in it
   * stay beside it.
   */
  async function lost(said: 'changed' | 'not-published' = 'changed') {
    const now = await read();
    if (now === null) return setError(said === 'not-published' ? 'unknown' : 'failed');
    if (said === 'not-published' && isInForceAlready(now)) return;
    if (!canEdit || isSameText(startingText(now), text)) {
      show(now);
      return setError(said);
    }
    setEmail(now);
    setSaved(startingText(now));
    setTheirs(now);
    if (said === 'not-published') setError(said);
  }

  async function run(change: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    await change();
    busy.current = false;
    setSaving(false);
  }

  function refused(failure: ApiFailure) {
    if (failure.status === 401) return window.location.assign('/session-ended');
    if (failure.code === 'notifications.conflict') return lost();
    return setError(messageOf(failure));
  }

  const save = () =>
    run(async () => {
      const sent = tidyText(text);
      const result = await callApi<EmailDraft>(
        'PUT',
        path,
        { state: email.state, expectedVersion: email.version, text: sent },
        csrfToken,
      );
      if (!result.ok) return refused(result.failure);
      const draft = result.body;
      const now = (await read()) ?? { ...email, draft, version: draft.version };
      goToText();
      setEmail(now);
      setSaved(sent);
      // Words written while it was saved stay, and stay unsaved.
      setText((shown) => (isSameText(shown, sent) ? sent : shown));
      setTheirs(null);
      if (now.draft !== null && now.draft.problems.length > 0) toast.info(t('saved-with-mistakes'));
      else toast.success(t('saved'));
    });

  const row: EmailRow = {
    ...email,
    id: email.mail,
    subject: null,
    isEdited: email.published !== null,
    hasDraft: email.draft !== null,
    attention: [],
    outdatedLanguages: [],
    changedAt: null,
    changedByName: null,
  };

  /** A step that replaces the draft as a whole, after its question. */
  const replaceDraft = (target: string, body: object, done: string) =>
    run(async () => {
      const result = await callApi<{ readonly version: number }>(
        'POST',
        target,
        { state: email.state, expectedVersion: email.version, ...body },
        csrfToken,
      );
      setOpen(null);
      setRestoring(null);
      setHistoryOpen(false);
      if (!result.ok) return refused(result.failure);
      goToText();
      const now = await read();
      // Without the email as it is now, the next step would name a version that is over.
      if (now === null) return window.location.reload();
      show(now);
      toast.success(done);
    });

  /** The email after a publish, or as somebody else left it. */
  async function afterPublish(failure?: string) {
    if (failure === 'notifications.conflict') await lost('not-published');
    else {
      const now = await read();
      if (now === null) return window.location.reload();
      if (failure === undefined || !isInForceAlready(now)) {
        goToText();
        show(now);
        setError(
          failure === undefined
            ? null
            : failure === 'notifications.mail-text-editing-off'
              ? 'switched-off'
              : 'not-published',
        );
      }
    }
    setOpen(null);
  }
  const notes = canEdit ? (preview.answer ?? email.draft ?? NO_NOTES) : NO_NOTES;
  // A problem of the whole text, or of a part the email does not show, has no field to stand under.
  const fields = new Set([
    ...email.parts.filter(({ lock }) => lock === null).map(({ id }) => id),
    ...text.added.map(({ id }) => id),
  ]);
  const loose = notes.problems.filter(({ part }) => part === null || !fields.has(part));
  const isBaseChanged = email.draft?.isBaseChanged === true || email.attention !== null;
  const note = NOTED_MAILS.find((mail) => mail === email.mail);
  const { lastChanged } = email;
  /** The form starts from an edited text that does not fit any more: people get the default. */
  const isUnused = email.attention?.reason === 'misfit';
  const state = !hasPreview
    ? ''
    : canEdit
      ? t(
          dirty
            ? 'shows.written'
            : email.draft !== null
              ? 'shows.draft'
              : isUnused
                ? 'shows.unused'
                : 'shows.sent',
        )
      : t(preview.answer?.from === 'draft' ? 'shows.draft' : 'shows.sent');
  const shared = {
    preview,
    state,
    canTranslate: permissionKeys.includes(TRANSLATION_EDIT_PERMISSION),
  };

  const conflict = (won: EmailText) => (
    <CompareBanner
      title={
        won.lastChanged === null
          ? t('conflict.title')
          : t('conflict.title-named', { name: whoOf(won.lastChanged) })
      }
      body={t('conflict.body')}
      comparison={
        <Comparison
          parts={won.parts}
          first={startingText(won)}
          second={text}
          titles={[t('compare.theirs'), t('compare.yours')]}
        />
      }
    >
      <Button
        variant="secondary"
        size="sm"
        onClick={() =>
          ask({
            title: t('conflict.use-title'),
            body: t('conflict.use-body'),
            confirmLabel: t('conflict.use'),
            cancelLabel: t('cancel'),
            onConfirm: () => {
              setText(startingText(won));
              setTheirs(null);
              goToText();
            },
          })
        }
      >
        {t('conflict.use')}
      </Button>
    </CompareBanner>
  );

  const hasHistory = email.editability === 'editable';
  const canTest = hasPreview && mayEdit;
  // A row whose draft is the default already has nothing to reset; without an edited text in force the default
  // is sent, and discarding the draft does the same.
  const canGoBack =
    canEdit &&
    canReset(row) &&
    email.published !== null &&
    (email.draft === null || dirty || !isSameText(saved, defaultText(email.parts)));
  const menu = [
    ...(!isWide && hasHistory
      ? [{ id: 'history', label: t('history'), onSelect: () => setHistoryOpen(true) }]
      : []),
    ...(!isWide && canTest
      ? [{ id: 'test', label: t('test'), onSelect: () => setOpen('test') }]
      : []),
    ...(canGoBack
      ? [{ id: 'reset', label: t('reset.action'), onSelect: () => setOpen('reset') }]
      : []),
    ...(canEdit && email.draft !== null
      ? [
          {
            id: 'discard',
            label: t('discard.action'),
            tone: 'critical' as const,
            onSelect: () => setOpen('discard'),
          },
        ]
      : []),
  ];
  /** What a step that replaces the draft takes away. */
  const losses = (
    <>
      {email.draft === null ? null : <p className="mt-3 mb-0">{tr('replaced-one')}</p>}
      {dirty ? <p className="mt-3 mb-0">{t('discard.unsaved')}</p> : null}
    </>
  );

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4">
      <PageHeader
        title={<bdi>{email.name}</bdi>}
        badges={
          hasPreview ? (
            <>
              <Badge tone={email.published === null ? 'neutral' : 'info'}>
                {tl(email.published === null ? 'text.default' : 'text.edited')}
              </Badge>
              {email.draft === null ? null : <Badge tone="attention">{tl('text.draft')}</Badge>}
            </>
          ) : null
        }
        actions={
          <>
            {hasPreview && !isWide ? (
              <Button variant="secondary" onClick={() => setOpen('preview')}>
                {t('preview')}
              </Button>
            ) : null}
            {isWide ? (
              <>
                {hasHistory ? (
                  <Button variant="secondary" onClick={() => setHistoryOpen(true)}>
                    {t('history')}
                  </Button>
                ) : null}
                {canTest ? (
                  <Button variant="secondary" onClick={() => setOpen('test')}>
                    {t('test')}
                  </Button>
                ) : null}
              </>
            ) : null}
            {menu.length === 0 ? null : <ActionMenu label={t('more')} items={menu} />}
            {canPublish ? (
              <Button
                softDisabled={block !== null}
                aria-describedby={block === null ? undefined : blockId}
                onClick={() => {
                  setError(null);
                  setOpen('publish');
                }}
              >
                {t('publish')}
              </Button>
            ) : null}
          </>
        }
      />
      {canPublish && block !== null ? (
        <p id={blockId} className="-mt-2 mb-0 text-sm text-fg-muted">
          {t(`blocked.${block}`)}
        </p>
      ) : null}
      {why === null ? null : (
        <SettingsViewOnlyBanner title={t(why === 'not-yet' ? 'soon' : 'view-only')}>
          {t(`why.${why}`)}
        </SettingsViewOnlyBanner>
      )}
      {canEdit && !email.isEditingOn ? <Banner tone="info">{t('publishing-off')}</Banner> : null}
      {error === null && theirs === null ? null : (
        <div ref={trouble} tabIndex={-1} className="flex flex-col gap-4 outline-none">
          {error === null ? null : <Banner tone="critical">{t(`error.${error}`)}</Banner>}
          {theirs === null ? null : conflict(theirs)}
        </div>
      )}
      {canEdit && isBaseChanged && theirs === null ? (
        <CompareBanner
          title={t(email.attention?.reason === 'misfit' ? 'base.misfit-title' : 'base.title')}
          body={t(
            email.draft?.isBaseChanged === false
              ? 'base.waiting'
              : dirty && !isUnused
                ? 'base.writing'
                : email.attention === null
                  ? 'base.draft'
                  : email.attention.reason === 'misfit'
                    ? 'base.misfit'
                    : 'base.changed',
          )}
          comparison={
            <Comparison
              parts={email.parts}
              first={defaultText(email.parts)}
              second={text}
              titles={[t('compare.default'), t('compare.yours')]}
            />
          }
        >
          {dirty || email.draft?.isBaseChanged === false ? null : (
            <Button variant="secondary" size="sm" loading={saving} onClick={() => void save()}>
              {t('base.keep')}
            </Button>
          )}
        </CompareBanner>
      ) : null}
      {canEdit && !isWide && preview.status === 'failed' ? (
        <PreviewFailed onRetry={preview.retry} />
      ) : null}
      {loose.length === 0 ? null : (
        <Banner tone="critical">
          {[...new Set(loose.map((problem) => wordsOf(problem)))].join(' ')}
        </Banner>
      )}
      <div
        className={
          isWide && hasPreview ? 'grid grid-cols-2 items-start gap-4' : 'flex flex-col gap-4'
        }
      >
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            void save();
          }}
        >
          <Card>
            <DataList
              missing="—"
              rows={[
                { label: tl('col.recipient'), value: tl(`recipient.${email.recipient}`) },
                { label: t('sent-when'), value: <bdi>{email.sentWhen}</bdi> },
                {
                  label: tl('col.changed'),
                  value:
                    lastChanged === null
                      ? null
                      : t('changed', {
                          at: shortInstantInZone(lastChanged.at, locale, zone, true),
                          name: whoOf(lastChanged),
                        }),
                },
              ]}
            />
          </Card>
          {email.parts.length === 0 ? null : (
            <div ref={words} tabIndex={-1} className="outline-none!">
              <Card title={t('text')}>
                {canEdit ? (
                  <p className="-mt-3 mb-0 text-sm text-fg-muted">
                    {t('intro')}
                    {email.isEditingOn && !mayPublish ? ` ${t('not-publisher')}` : null}
                  </p>
                ) : null}
                {note === undefined || !canEdit ? null : (
                  <Banner tone="attention">
                    {t(
                      note === 'sellers.changes-requested'
                        ? 'note.changes-requested'
                        : 'note.application-receipt',
                    )}
                  </Banner>
                )}
                {email.parts.some(({ type }) => type === 'heading') ? null : (
                  <p className="m-0 text-sm text-fg-muted">{t('no-heading')}</p>
                )}
                <EmailFields
                  email={email}
                  text={text}
                  canEdit={canEdit}
                  notes={notes}
                  onChange={setText}
                />
              </Card>
            </div>
          )}
          {canEdit ? (
            <FormSaveBar
              dirty={dirty}
              saving={saving}
              saveLabel={t('save')}
              note={t('save-note')}
              onDiscard={() => {
                setText(saved);
                setError(null);
                setTheirs(null);
              }}
            />
          ) : null}
        </form>
        {hasPreview && isWide ? (
          <div className="sticky top-4 min-w-0">
            <EmailPreviewPane {...shared} />
          </div>
        ) : null}
      </div>
      {hasPreview && !isWide ? (
        <EmailPreviewWindow
          {...shared}
          name={email.name}
          open={open === 'preview'}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === 'test' ? (
        <TestEmailsDialog
          task={{ kind: 'test', rows: [row] }}
          csrfToken={csrfToken}
          address={address}
          zone={zone}
          {...(dirty ? { note: t('test-unsaved') } : {})}
          onClose={() => setOpen(null)}
        />
      ) : null}
      <ConfirmAction
        open={open === 'discard'}
        level={2}
        title={t('discard.title', { name: email.name })}
        body={
          <>
            <p className="m-0">
              {t(email.published === null ? 'discard.body-default' : 'discard.body-edited')}
            </p>
            {dirty ? <p className="mt-3 mb-0">{t('discard.unsaved')}</p> : null}
          </>
        }
        rowName=""
        confirmLabel={t('discard.confirm')}
        cancelLabel={t('cancel')}
        pending={saving}
        onConfirm={() => void replaceDraft(`${path}/discard`, {}, t('discarded'))}
        onCancel={() => setOpen(null)}
      />
      <ConfirmAction
        open={open === 'reset'}
        level={2}
        title={tr('title', { name: email.name })}
        body={
          <>
            <p className="m-0">{tr('edited-one')}</p>
            {losses}
          </>
        }
        rowName=""
        confirmLabel={tr('confirm')}
        cancelLabel={t('cancel')}
        pending={saving}
        onConfirm={() => void replaceDraft(resetPath(row), {}, t('reset.done'))}
        onCancel={() => setOpen(null)}
      />
      {open === 'publish' && email.draft !== null ? (
        <PublishDialog
          email={email}
          csrfToken={csrfToken}
          zone={zone}
          onClose={() => setOpen(null)}
          onPublished={afterPublish}
          onOutdated={afterPublish}
        />
      ) : null}
      {isHistoryOpen ? (
        <EmailHistoryPanel
          email={email}
          zone={zone}
          canRestore={canEdit}
          onRestore={setRestoring}
          onClose={() => setHistoryOpen(false)}
        />
      ) : null}
      <ConfirmAction
        open={restoring !== null}
        level={2}
        title={t('restore.title', { number: restoring ?? 0 })}
        body={
          <>
            <p className="m-0">{t('restore.body')}</p>
            {losses}
          </>
        }
        rowName=""
        confirmLabel={t('restore.confirm')}
        cancelLabel={t('cancel')}
        pending={saving}
        onConfirm={() =>
          void replaceDraft(`${path}/restore`, { revision: restoring }, t('restore.done'))
        }
        onCancel={() => setRestoring(null)}
      />
      {confirmDialog}
      {leave}
    </div>
  );
}
