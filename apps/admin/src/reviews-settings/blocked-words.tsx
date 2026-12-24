'use client';

import {
  Banner,
  Button,
  IconButton,
  TextAreaField,
  TextField,
  toast,
  useConfirm,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { reviewsProblemOf } from './errors.ts';
import {
  BLOCKED_WORDS_PATH,
  blockedWordsOf,
  LANGUAGE_CODE,
  typedWords,
  WORD_MAX,
  WORD_MIN,
  WORDS_PER_ADD,
  type BlockedWord,
} from './types.ts';

const P = 'reviews-settings.blocked-words';

/** Why the typed words can't be sent; null when they can. */
function typedProblem(language: string, words: readonly string[]): 'language' | 'words' | null {
  if (!LANGUAGE_CODE.test(language)) return 'language';
  if (words.length === 0 || words.length > WORDS_PER_ADD) return 'words';
  const bad = words.some((word) => {
    const length = Array.from(word).length;
    return length < WORD_MIN || length > WORD_MAX;
  });
  return bad ? 'words' : null;
}

/**
 * The Moderation tab's blocked words (reviews v2 phase 0, PR 1b): the Market's live words by
 * language, which the "Bad language" check flags in any review, whatever its language. Each add and
 * remove is saved at once, after a fresh two-step code, and audited; it is not part of the page's
 * Save. The words are shown only here, to admins holding the Buyer reviews view key.
 */
export function BlockedWords({
  canManage,
  csrfToken,
  onChanged,
}: {
  readonly canManage: boolean;
  readonly csrfToken: string;
  /** Called after an add or a remove, so other parts of the page can read again. */
  readonly onChanged?: () => void;
}) {
  const t = useTranslations(P);
  const confirm = useConfirm();
  const guarded = useGuardedCall();
  const [words, setWords] = useState<readonly BlockedWord[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [language, setLanguage] = useState('en');
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState<'language' | 'words' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    void (async () => {
      const answer = await callApi<unknown>('GET', BLOCKED_WORDS_PATH);
      if (!answer.ok && answer.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      const rows = answer.ok ? blockedWordsOf(answer.body) : null;
      setFailed(rows === null);
      setWords(rows);
    })();
  }, [version]);

  const failedCall = (failure: { status: number; code: string }) => {
    if (failure.status === 401) window.location.assign('/session-ended');
    else setProblem(reviewsProblemOf(failure));
  };

  async function add() {
    setProblem(null);
    const sent = typedWords(typed);
    const wrong = typedProblem(language.trim(), sent);
    setTypedError(wrong);
    if (wrong !== null) return;
    setBusy('add');
    const answer = await guarded<{ added?: readonly unknown[]; alreadyListed?: number }>(
      'POST',
      BLOCKED_WORDS_PATH,
      { language: language.trim(), words: sent },
      csrfToken,
    );
    setBusy(null);
    if (answer.ok) {
      setTyped('');
      setVersion((value) => value + 1);
      onChanged?.();
      toast.success(
        t('added', {
          added: answer.body.added?.length ?? 0,
          listed: answer.body.alreadyListed ?? 0,
        }),
      );
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (reviewsProblemOf(answer.failure) === 'invalid') setTypedError('words');
    else failedCall(answer.failure);
  }

  async function remove(word: BlockedWord) {
    setProblem(null);
    setBusy(word.id);
    const answer = await guarded<unknown>(
      'POST',
      `${BLOCKED_WORDS_PATH}/${word.id}/remove`,
      {},
      csrfToken,
    );
    setBusy(null);
    if (answer.ok) {
      setVersion((value) => value + 1);
      onChanged?.();
      toast.success(t('removed', { word: word.word }));
      return;
    }
    if (isStepUpCancelled(answer)) return;
    failedCall(answer.failure);
  }

  const languages = [...new Set((words ?? []).map((word) => word.language))];

  return (
    <div className="flex flex-col gap-4 px-5 py-4">
      {confirm.dialog}
      <p className="text-sm">
        <a className="font-medium text-link underline" href="/settings/blocked-words">
          {t('full-list')}
        </a>
      </p>
      {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      {failed ? (
        <Banner tone="critical">{t('load-failed')}</Banner>
      ) : words === null ? (
        <p className="text-sm text-fg-muted">{t('loading')}</p>
      ) : words.length === 0 ? (
        <p className="text-sm text-fg-muted">{t('empty')}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {languages.map((code) => (
            <section key={code} aria-label={t('language-list', { language: code })}>
              <h4 className="mb-2 text-sm font-semibold" dir="ltr">
                {t('language-list', { language: code })}
              </h4>
              <ul className="flex flex-wrap gap-2">
                {words
                  .filter((word) => word.language === code)
                  .map((word) => (
                    <li
                      key={word.id}
                      className="flex items-center gap-1 rounded-full border border-line py-0.5 ps-3 pe-1 text-sm"
                    >
                      <span dir="auto">{word.word}</span>
                      {canManage ? (
                        <IconButton
                          icon="x"
                          label={t('remove', { word: word.word })}
                          loading={busy === word.id}
                          disabled={busy !== null}
                          onClick={() =>
                            confirm.ask({
                              title: t('remove-title', { word: word.word }),
                              body: t('remove-body'),
                              confirmLabel: t('remove-yes'),
                              cancelLabel: t('cancel'),
                              onConfirm: () => void remove(word),
                            })
                          }
                        />
                      ) : null}
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {canManage ? (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <div className="md:max-w-80">
            <TextField
              label={t('language')}
              help={t('language-help')}
              error={typedError === 'language' ? t('language-error') : undefined}
              name="blocked-language"
              dir="ltr"
              autoComplete="off"
              value={language}
              onChange={(event) => setLanguage(event.target.value.toLowerCase())}
            />
          </div>
          <TextAreaField
            label={t('words')}
            help={t('words-help', { max: WORDS_PER_ADD, min: WORD_MIN, longest: WORD_MAX })}
            error={typedError === 'words' ? t('words-error', { max: WORDS_PER_ADD }) : undefined}
            rows={3}
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
          <div>
            <Button
              variant="secondary"
              loading={busy === 'add'}
              disabled={busy !== null}
              onClick={() => void add()}
            >
              {t('add')}
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
