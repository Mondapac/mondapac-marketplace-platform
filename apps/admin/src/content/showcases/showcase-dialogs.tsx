'use client';

import { Banner, Button, Dialog, RadioGroup, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { languageLabel, listText } from '../../shared/intl.ts';
import { messageOf, useShowcaseCommand, type CommandProblem } from './showcase-commands.ts';
import {
  ownTextsOf,
  untranslatedLanguages,
  useShowcaseTranslations,
} from './showcase-translations.tsx';
import {
  NAME_MAX,
  SHOWCASES_API_PATH,
  CREATABLE_CONTENTS,
  detailPath,
  showcasePath,
  type ShowcaseCommand,
  type ShowcaseContent,
  type ShowcaseDetail,
} from './showcase-types.ts';

/** The refusal of a command as a banner. */
export function CommandProblemView({ problem }: { readonly problem: CommandProblem }) {
  const t = useTranslations('content.showcases.dialog');
  return <Banner tone="critical">{t(`problem.${problem.message}`)}</Banner>;
}

/** The commands that only need a yes: each has its own words under `content.showcases.dialog.<kind>`. */
export type ConfirmKind = Extract<ShowcaseCommand, 'pause' | 'resume' | 'archive' | 'duplicate'>;

/**
 * Pause, resume, archive and copy, each behind one confirmation. The panel shows the control only
 * to a holder of the key; the API checks it again.
 */
export function ShowcaseConfirmDialog({
  kind,
  showcase,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly kind: ConfirmKind;
  readonly showcase: { readonly id: string; readonly name: string };
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: ShowcaseDetail) => void;
  /** The showcase changed meanwhile and the dialog was closed: read the list again. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('content.showcases.dialog');
  const command = useShowcaseCommand(csrfToken);
  const values = { name: showcase.name };
  const stale = command.problem?.stale === true;
  function close() {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  }
  async function confirm() {
    const detail = await command.run(showcase.id, kind);
    if (detail !== null) onDone(detail);
  }
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open
      initialFocus={cancelButton}
      title={t(`${kind}.title`, values)}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('close')}</Button>
        ) : (
          <>
            <Button
              ref={cancelButton}
              variant="secondary"
              onClick={close}
              disabled={command.pending}
            >
              {t('cancel')}
            </Button>
            <Button
              variant={kind === 'archive' ? 'destructive-solid' : 'primary'}
              loading={command.pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`${kind}.body`, values)}</p>
        {command.problem === null ? null : <CommandProblemView problem={command.problem} />}
      </div>
    </Dialog>
  );
}

type Load = 'loading' | 'ready' | 'failed';

/**
 * Publish the reviewed draft (storefront.showcase.publish, protected). The dialog reads the
 * showcase again, lists the checks of the draft and sends the version and its `updatedAt` as it
 * read them: a draft saved since is refused. A blocking check stops the button; the editor fixes it.
 */
export function ShowcasePublishDialog({
  showcase,
  csrfToken,
  onClose,
  onDone,
  onStale,
  canTranslate = false,
}: {
  readonly showcase: { readonly id: string; readonly name: string };
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: ShowcaseDetail) => void;
  readonly onStale: () => void;
  /** Holds the translation key: the window reads the translations and warns when one is missing. */
  readonly canTranslate?: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('content.showcases.dialog.publish');
  const td = useTranslations('content.showcases.dialog');
  const router = useRouter();
  const command = useShowcaseCommand(csrfToken);
  const [load, setLoad] = useState<Load>('loading');
  const [detail, setDetail] = useState<ShowcaseDetail | null>(null);
  const latest = useRef(0);
  const cancelButton = useRef<HTMLButtonElement>(null);

  const read = useCallback(async () => {
    const ticket = ++latest.current;
    setLoad('loading');
    const result = await callApi<ShowcaseDetail>('GET', detailPath(showcase.id));
    if (ticket !== latest.current) return;
    if (!result.ok) {
      if (result.failure.status === 401) {
        router.replace('/session-ended');
        return;
      }
      setDetail(null);
      setLoad('failed');
      return;
    }
    setDetail(result.body);
    setLoad('ready');
  }, [showcase.id, router]);

  useEffect(() => {
    void read();
    return () => {
      latest.current++;
    };
  }, [read]);

  const draft = detail?.draft ?? null;
  const ownTexts = ownTextsOf(draft?.config ?? null);
  // A missing translation never stops a publish (design v5 section 5): it is one more warning.
  const translations = useShowcaseTranslations(showcase.id, canTranslate && ownTexts.size > 0);
  const untranslated =
    ownTexts.size > 0 && translations.load.state === 'ready'
      ? untranslatedLanguages(showcase.id, ownTexts, translations.load.languages)
      : [];
  const blocking = detail?.checks.filter((check) => check.severity === 'block') ?? [];
  const warnings = detail?.checks.filter((check) => check.severity === 'warn') ?? [];
  const stale = command.problem?.stale === true;
  function close() {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  }
  async function publish() {
    if (draft === null) return;
    const done = await command.run(showcase.id, 'publish', {
      versionId: draft.id,
      updatedAt: draft.updatedAt,
    });
    if (done !== null) onDone(done);
  }

  return (
    <Dialog
      open
      title={t('title', { name: showcase.name })}
      initialFocus={cancelButton}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{td('close')}</Button>
        ) : (
          <>
            <Button
              ref={cancelButton}
              variant="secondary"
              onClick={close}
              disabled={command.pending}
            >
              {td('cancel')}
            </Button>
            <Button
              loading={command.pending}
              disabled={load !== 'ready' || draft === null || blocking.length > 0}
              onClick={() => void publish()}
            >
              {t('action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        {load === 'loading' ? <p role="status">{t('loading')}</p> : null}
        {load === 'failed' ? (
          <Banner tone="critical">
            <p>{t('error')}</p>
            <button
              type="button"
              className="mt-1 font-medium underline"
              onClick={() => void read()}
            >
              {t('retry')}
            </button>
          </Banner>
        ) : null}
        {load === 'ready' && draft === null ? <Banner tone="info">{t('no-draft')}</Banner> : null}
        {load === 'ready' && draft !== null ? (
          <>
            <p>{t('body', { version: draft.versionNo })}</p>
            {blocking.length > 0 ? (
              <Banner tone="critical">
                <p className="font-medium">{t('blocking')}</p>
                <ul className="mt-1 list-disc ps-5">
                  {blocking.map((check, index) => (
                    <li key={`${check.code}-${check.path}-${index}`}>
                      {t.has(`check.${check.code}`) ? t(`check.${check.code}`) : check.code}
                    </li>
                  ))}
                </ul>
              </Banner>
            ) : null}
            {warnings.length > 0 || untranslated.length > 0 ? (
              <Banner tone="attention">
                <p className="font-medium">{t('warnings')}</p>
                <ul className="mt-1 list-disc ps-5">
                  {warnings.map((check, index) => (
                    <li key={`${check.code}-${check.path}-${index}`}>
                      {t.has(`check.${check.code}`) ? t(`check.${check.code}`) : check.code}
                    </li>
                  ))}
                  {untranslated.length > 0 ? (
                    <li>
                      {t('untranslated', {
                        languages: listText(
                          untranslated.map((each) => languageLabel(each, locale)),
                          locale,
                        ),
                      })}
                    </li>
                  ) : null}
                </ul>
              </Banner>
            ) : null}
            <p className="text-sm text-fg-muted">
              {t('pages', { count: detail?.usedOn.length ?? 0 })}
            </p>
          </>
        ) : null}
        {command.problem === null ? null : <CommandProblemView problem={command.problem} />}
      </div>
    </Dialog>
  );
}

/**
 * New showcase: a name and the content type, which never changes after this. The answer is a draft
 * with the default settings; the admin goes on to its page to set it up.
 */
export function ShowcaseCreateDialog({
  csrfToken,
  onClose,
}: {
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.showcases.create');
  const tc = useTranslations('content.showcases.content');
  const router = useRouter();
  const [name, setName] = useState('');
  const [content, setContent] = useState<ShowcaseContent>('product');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function create() {
    if (inFlight.current) return;
    const trimmed = name.trim();
    if (trimmed === '') {
      setError(t('name-needed'));
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    const result = await callApi<ShowcaseDetail>(
      'POST',
      SHOWCASES_API_PATH,
      { internalName: trimmed, content },
      csrfToken,
    );
    inFlight.current = false;
    if (result.ok) {
      router.push(showcasePath(result.body.id));
      return;
    }
    setPending(false);
    if (result.failure.status === 401) {
      router.replace('/session-ended');
      return;
    }
    const message = messageOf(result.failure);
    setError(message === 'invalid' ? t('invalid') : t(message === 'denied' ? 'denied' : 'failed'));
  }

  return (
    <Dialog
      open
      title={t('title')}
      onClose={() => (pending ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button loading={pending} onClick={() => void create()}>
            {t('action')}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void create();
        }}
      >
        <TextField
          label={t('name')}
          help={t('name-help')}
          value={name}
          maxLength={NAME_MAX}
          error={error === t('name-needed') ? error : undefined}
          onChange={(event) => setName(event.target.value)}
        />
        <RadioGroup
          legend={t('content')}
          name="showcase-content"
          value={content}
          options={CREATABLE_CONTENTS.map((value) => ({
            value,
            label: tc(value),
            help: t(`content-help.${value}`),
          }))}
          onChange={(value) => setContent(value as ShowcaseContent)}
          disabled={pending}
          note={t('content-note')}
        />
        {error !== null && error !== t('name-needed') ? (
          <Banner tone="critical">{error}</Banner>
        ) : null}
      </form>
    </Dialog>
  );
}
