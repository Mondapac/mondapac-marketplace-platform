'use client';

import { Banner, Button, CheckboxRow, Dialog, Select, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import {
  AI_DRAFT_PARTS_PATH,
  AI_DRAFT_SAMPLE_PATH,
  AI_DRAFTS_APPROVE_PATH,
  placeOf,
  type TranslationLanguage,
} from './types.ts';
import { problemOf } from './writes.ts';

interface DraftPart {
  readonly kind: 'admin' | 'seller';
  readonly area: string;
  /** May be approved together. */
  readonly texts: number;
  /** Sensitive or doubtful: approved one by one in the list. */
  readonly alone: number;
}

interface Sample {
  readonly texts: number;
  readonly more: boolean;
  /** Names exactly these texts; the API approves nothing when one of them changed. */
  readonly digest: string;
  readonly sample: readonly {
    readonly key: string;
    readonly english: string;
    readonly text: string;
  }[];
}

const idOf = (part: DraftPart): string => `${part.kind}:${part.area}`;

/**
 * Approves the AI drafts of one area of a panel together (translation plan 2.1): choose the area, read
 * the sample the API picked, say that it is right, approve. Texts of the site, mails and pages, and
 * sensitive or doubtful ones, are never among them: they stay in the list, one by one.
 */
export function ApproveDraftsDialog({
  language,
  csrfToken,
  onClose,
  onApproved,
}: {
  readonly language: TranslationLanguage;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Texts were approved, perhaps not all of them: the list is out of date. `close` when all went well. */
  readonly onApproved: (close: boolean) => void;
}) {
  const locale = useLocale();
  const t = useTranslations('translations.bulk');
  const kinds = useTranslations('translations.list.filter.kind');
  const errors = useTranslations('translations.error');
  const [parts, setParts] = useState<readonly DraftPart[] | null>(null);
  const [chosen, setChosen] = useState('');
  const [sample, setSample] = useState<Sample | null>(null);
  const [read, setRead] = useState(false);
  const [pending, setPending] = useState(false);
  /** A request that failed: a key under `translations.error`. */
  const [problem, setProblem] = useState<string | null>(null);
  /** Why there is a new sample. It stays until another area is chosen or the approval is done. */
  const [notice, setNotice] = useState<'changed' | 'stopped' | null>(null);
  /** Counts the reasons shown: the same one twice takes the focus twice. */
  const [raised, setRaised] = useState(0);
  const cancel = useRef<HTMLButtonElement | null>(null);
  const banner = useRef<HTMLDivElement | null>(null);
  const inFlight = useRef(false);
  /** The answer of an area that is not chosen any more is dropped. */
  const asked = useRef('');

  const fail = useCallback((failure: ApiFailure) => {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(failure));
    setRaised((count) => count + 1);
  }, []);

  const load = useCallback(async () => {
    const result = await callApi<{ readonly parts: readonly DraftPart[] }>(
      'GET',
      `${AI_DRAFT_PARTS_PATH}?${new URLSearchParams({ language: language.code }).toString()}`,
    );
    if (result.ok) setParts(result.body.parts);
    else fail(result.failure);
  }, [language.code, fail]);
  useEffect(() => {
    void load();
  }, [load]);

  const open = (parts ?? []).filter((part) => part.texts > 0);
  const part = open.find((each) => idOf(each) === chosen);

  async function choose(next: DraftPart | undefined): Promise<void> {
    const id = next === undefined ? '' : idOf(next);
    asked.current = id;
    setChosen(id);
    if (id !== chosen) setNotice(null);
    setSample(null);
    setRead(false);
    setProblem(null);
    if (next === undefined) return;
    const query = new URLSearchParams({
      language: language.code,
      kind: next.kind,
      area: next.area,
    });
    const result = await callApi<Sample>('GET', `${AI_DRAFT_SAMPLE_PATH}?${query.toString()}`);
    if (asked.current !== id) return;
    if (result.ok) setSample(result.body);
    else fail(result.failure);
  }

  async function approve() {
    if (inFlight.current || part === undefined || sample === null) return;
    inFlight.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<{ readonly approved: number; readonly skipped: number }>(
      'POST',
      AI_DRAFTS_APPROVE_PATH,
      { language: language.code, kind: part.kind, area: part.area, digest: sample.digest },
      csrfToken,
    );
    inFlight.current = false;
    setPending(false);
    if (result.ok) {
      const { approved, skipped } = result.body;
      if (approved > 0) toast.success(t('done', { count: approved }));
      if (skipped > 0) toast.info(t('skipped', { count: skipped }));
      onApproved(true);
      return;
    }
    const moved = result.failure.code === 'translations.conflict';
    // A refusal approved nothing, and says what to do.
    if (!moved && result.failure.status >= 400 && result.failure.status < 500) {
      fail(result.failure);
      return;
    }
    // The texts moved since the sample was read, or the approval stopped on its way and a part of them is
    // approved: the person reads a new sample before the rest.
    // After a stop, a conflict does not mean that nothing was approved: the first warning stays.
    setNotice((before) => (moved && before !== 'stopped' ? 'changed' : 'stopped'));
    setRaised((count) => count + 1);
    if (!moved) onApproved(false);
    void load();
    await choose(part);
  }

  // A new sample takes the place of the one that was read, or nothing does: the reason takes the focus.
  useEffect(() => {
    if (raised > 0) banner.current?.focus();
  }, [raised]);

  return (
    <Dialog
      open
      title={t('title', { language: languageLabel(language, locale) })}
      onClose={pending ? () => undefined : onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => void approve()}
            loading={pending}
            disabled={!read || sample === null}
          >
            {t('confirm', { count: sample?.texts ?? 0 })}
          </Button>
        </>
      }
    >
      <p>{t('body')}</p>
      {problem === null && notice === null ? null : (
        <div ref={banner} tabIndex={-1} className="mt-4 flex flex-col gap-3 outline-none!">
          {notice === null ? null : <Banner tone="attention">{t(notice)}</Banner>}
          {problem === null ? null : (
            <Banner tone="critical">
              {errors(problem)}{' '}
              <button
                type="button"
                className="font-medium underline"
                onClick={() => {
                  // This button goes away with the reason.
                  cancel.current?.focus();
                  setProblem(null);
                  void load();
                  // An area that left the list has no sample any more; what is known about it stays.
                  if (part !== undefined) void choose(part);
                }}
              >
                {t('retry')}
              </button>
            </Banner>
          )}
        </div>
      )}
      {parts === null ? (
        problem === null ? (
          <p className="mt-4 text-sm text-fg-muted" role="status">
            {t('loading')}
          </p>
        ) : null
      ) : open.length === 0 ? (
        <p className="mt-4">{t('nothing')}</p>
      ) : (
        <div className="mt-4 flex flex-col gap-4">
          <Select
            label={t('area')}
            value={chosen}
            disabled={pending}
            options={[
              { value: '', label: t('choose') },
              ...open.map((each) => ({
                value: idOf(each),
                label: t('one-area', {
                  panel: kinds(each.kind),
                  area: placeOf(each.area).area,
                  count: each.texts,
                }),
              })),
            ]}
            onChange={(event) =>
              void choose(open.find((each) => idOf(each) === event.target.value))
            }
          />
          {part === undefined || part.alone === 0 ? null : (
            <p className="text-sm text-fg-muted">{t('alone', { count: part.alone })}</p>
          )}
          {part === undefined || sample !== null || problem !== null ? null : (
            <p className="text-sm text-fg-muted" role="status">
              {t('loading')}
            </p>
          )}
          {sample === null ? null : sample.texts === 0 ? (
            <p role="status">{t('none-left')}</p>
          ) : (
            <>
              {notice === null ? null : <p>{t('again')}</p>}
              <p role="status">
                {t('sample', { shown: sample.sample.length, count: sample.texts })}
                {sample.more ? ` ${t('more', { count: sample.texts })}` : ''}
              </p>
              <ul
                className="flex max-h-80 flex-col gap-3 overflow-auto focus-visible:-outline-offset-2!"
                tabIndex={0}
                aria-label={t('sample-label')}
              >
                {sample.sample.map(({ key, english, text }) => (
                  <li key={key} className="wrap-anywhere">
                    <span dir="ltr" lang="en" className="block whitespace-pre-wrap text-fg-muted">
                      {english}
                    </span>
                    <span
                      dir={language.direction}
                      lang={language.code}
                      className="block whitespace-pre-wrap"
                    >
                      {text}
                    </span>
                    <code dir="ltr" className="block text-sm text-fg-muted">
                      {key}
                    </code>
                  </li>
                ))}
              </ul>
              <p className="text-sm text-fg-muted">{t('wrong')}</p>
              <CheckboxRow
                label={t('read', { count: sample.sample.length })}
                checked={read}
                disabled={pending}
                onChange={(event) => setRead(event.target.checked)}
              />
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}
