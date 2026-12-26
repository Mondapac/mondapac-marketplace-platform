'use client';

import {
  Banner,
  Button,
  Dialog,
  FileButton,
  Select,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { languageLabel } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { problemOf } from './problem.ts';
import {
  BLOCKED_WORDS_PATH,
  BLOCKED_WORD_AREAS,
  categoryLabel,
  fileAsBase64,
  MAX_IMPORT_BYTES,
  WORDS_PER_ADD,
  type BlockedWordCategory,
  type BlockedWordLanguage,
  type BlockedWordRow,
  type ImportReport,
  type TestAnswer,
} from './types.ts';

const P = 'blocked-words';

/** The words of a box: one per line, or separated by commas. */
export function typedWords(text: string): readonly string[] {
  return text
    .split(/[\n,،]/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
}

function activeCategories(categories: readonly BlockedWordCategory[]) {
  return categories.filter((category) => !category.archived);
}

function useCategoryOptions(categories: readonly BlockedWordCategory[]) {
  const locale = useLocale();
  return useMemo(
    () =>
      activeCategories(categories).map((category) => ({
        value: category.id,
        label: categoryLabel(category, locale),
      })),
    [categories, locale],
  );
}

/** Add words: the current language, a category, an optional note, one word or phrase per line. */
export function AddWordsDialog({
  language,
  categories,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly language: BlockedWordLanguage;
  readonly categories: readonly BlockedWordCategory[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations(`${P}.add`);
  const tp = useTranslations(`${P}.problem`);
  const guarded = useGuardedCall();
  const options = useCategoryOptions(categories);
  const [text, setText] = useState('');
  const [categoryId, setCategoryId] = useState(options[0]?.value ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [wordsError, setWordsError] = useState(false);
  const inFlight = useRef(false);

  async function save() {
    if (inFlight.current) return;
    const words = typedWords(text);
    setWordsError(words.length === 0 || words.length > WORDS_PER_ADD);
    setProblem(null);
    if (words.length === 0 || words.length > WORDS_PER_ADD || categoryId === '') return;
    inFlight.current = true;
    setBusy(true);
    const answer = await guarded<{ added?: readonly unknown[]; alreadyListed?: number }>(
      'POST',
      BLOCKED_WORDS_PATH,
      {
        language: language.code,
        categoryId,
        words,
        ...(note.trim() === '' ? {} : { note: note.trim() }),
      },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    if (answer.ok) {
      toast.success(
        t('done', {
          added: answer.body.added?.length ?? 0,
          listed: answer.body.alreadyListed ?? 0,
        }),
      );
      onChanged();
      onClose();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const key = problemOf(answer.failure);
    if (key === 'invalid') setWordsError(true);
    setProblem(key);
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title', { language: languageLabel(language, locale) })}
      onClose={busy ? () => undefined : onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void save()} disabled={busy}>
            {busy ? t('working') : t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
        <TextAreaField
          label={t('words')}
          help={t('words-help', { max: WORDS_PER_ADD })}
          error={wordsError ? t('words-error', { max: WORDS_PER_ADD }) : undefined}
          value={text}
          rows={6}
          dir="auto"
          lang={language.code}
          onChange={(event) => setText(event.target.value)}
        />
        <Select
          label={t('category')}
          options={options}
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
        />
        <TextField
          label={t('note')}
          optionalLabel={t('optional')}
          help={t('note-help')}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <p className="text-sm text-fg-muted">{t('everywhere')}</p>
      </div>
    </Dialog>
  );
}

/** Import an XLSX file into the language: a check first (nothing saved), then the import. */
export function ImportDialog({
  language,
  categories,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly language: BlockedWordLanguage;
  readonly categories: readonly BlockedWordCategory[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations(`${P}.import`);
  const tp = useTranslations(`${P}.problem`);
  const guarded = useGuardedCall();
  const options = useCategoryOptions(categories);
  const defaultCategory =
    categories.find((category) => category.code === 'profanity' && !category.archived)?.id ??
    options[0]?.value ??
    '';
  const [categoryId, setCategoryId] = useState(defaultCategory);
  const [data, setData] = useState<{ readonly name: string; readonly base64: string } | null>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState<'check' | 'import' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function pick(files: FileList | null) {
    const file = files?.[0];
    setReport(null);
    setProblem(null);
    if (file === undefined) return;
    if (file.size > MAX_IMPORT_BYTES) {
      setData(null);
      setProblem('too-large');
      return;
    }
    const base64 = await fileAsBase64(file);
    setData({ name: file.name, base64 });
    await check(base64);
  }

  async function check(base64: string) {
    setBusy('check');
    const answer = await callApi<ImportReport>(
      'POST',
      `${BLOCKED_WORDS_PATH}/import/check`,
      { language: language.code, categoryId, data: base64, dryRun: true },
      csrfToken,
    );
    setBusy(null);
    if (answer.ok) setReport(answer.body);
    else if (answer.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(problemOf(answer.failure));
  }

  async function run() {
    if (inFlight.current || data === null) return;
    inFlight.current = true;
    setBusy('import');
    setProblem(null);
    const answer = await guarded<ImportReport>(
      'POST',
      `${BLOCKED_WORDS_PATH}/import`,
      { language: language.code, categoryId, data: data.base64 },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(null);
    if (answer.ok) {
      toast.success(t('done', { added: answer.body.added }));
      onChanged();
      onClose();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(answer.failure));
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title', { language: languageLabel(language, locale) })}
      onClose={busy === null ? onClose : () => undefined}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy !== null}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() => void run()}
            disabled={busy !== null || report === null || report.toAdd === 0}
          >
            {busy === 'import' ? t('working') : t('confirm', { count: report?.toAdd ?? 0 })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>
          {t('body', { sheet: language.englishName, max: Math.round(MAX_IMPORT_BYTES / 1000) })}
        </p>
        {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
        <Select
          label={t('category')}
          help={t('category-help')}
          options={options}
          value={categoryId}
          disabled={busy !== null}
          onChange={(event) => {
            setCategoryId(event.target.value);
            setReport(null);
          }}
        />
        <div className="flex flex-wrap items-center gap-3">
          <FileButton
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={busy !== null}
            onFiles={(files) => void pick(files)}
          >
            {data === null ? t('choose') : t('choose-another')}
          </FileButton>
          {data === null ? null : <span className="text-sm wrap-anywhere">{data.name}</span>}
          {data !== null && report === null && busy === null ? (
            <Button variant="secondary" onClick={() => void check(data.base64)}>
              {t('check-again')}
            </Button>
          ) : null}
        </div>
        {busy === 'check' ? <p className="text-sm text-fg-muted">{t('checking')}</p> : null}
        {report === null ? null : (
          <div aria-live="polite" className="flex flex-col gap-2">
            <Banner tone={report.refused > 0 ? 'attention' : 'info'}>
              {t('report', {
                rows: report.rowsRead,
                add: report.toAdd,
                listed: report.alreadyListed,
                refused: report.refused,
              })}
            </Banner>
            {report.refusedRows.length === 0 ? null : (
              <ul className="max-h-48 list-disc overflow-auto ps-5 text-sm">
                {report.refusedRows.map((row) => (
                  <li key={`${row.row}-${row.reason}`}>
                    {t('refused-row', { row: row.row, reason: t(`reason.${row.reason}`) })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Test a text: which areas would refuse or hold it, and which listed words it hit. */
export function TestDialog({
  categories,
  csrfToken,
  onClose,
}: {
  readonly categories: readonly BlockedWordCategory[];
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations(`${P}.test`);
  const tp = useTranslations(`${P}.problem`);
  const locale = useLocale();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<TestAnswer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const byId = new Map(categories.map((category) => [category.id, category]));

  async function run() {
    if (text.trim() === '') return;
    setBusy(true);
    setProblem(null);
    const result = await callApi<TestAnswer>(
      'POST',
      `${BLOCKED_WORDS_PATH}/test`,
      { text },
      csrfToken,
    );
    setBusy(false);
    if (result.ok) setAnswer(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(problemOf(result.failure));
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('close')}
          </Button>
          <Button onClick={() => void run()} disabled={busy || text.trim() === ''}>
            {busy ? t('working') : t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <p>{t('body')}</p>
        {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
        <TextAreaField
          label={t('text')}
          value={text}
          rows={5}
          maxLength={5000}
          dir="auto"
          onChange={(event) => {
            setText(event.target.value);
            setAnswer(null);
          }}
        />
        {answer === null ? null : (
          <div aria-live="polite" className="flex flex-col gap-3">
            <div className="overflow-x-auto">
              <table className="w-full text-start text-sm">
                <caption className="sr-only">{t('result')}</caption>
                <tbody>
                  {BLOCKED_WORD_AREAS.map((area) => (
                    <tr key={area} className="border-b border-line">
                      <th scope="row" className="py-2 pe-3 text-start font-medium">
                        {t(`area.${area}`)}
                      </th>
                      <td className="py-2">{t(`outcome.${answer.outcome[area]}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {answer.hits.length === 0 ? (
              <p className="text-sm text-fg-muted">{t('no-hits')}</p>
            ) : (
              <ul className="flex flex-col gap-1 text-sm">
                {answer.hits.map((hit) => {
                  const category = byId.get(hit.categoryId);
                  return (
                    <li key={hit.id} className="flex flex-wrap gap-2">
                      <span dir="auto" lang={hit.language} className="font-semibold">
                        {hit.word}
                      </span>
                      <span className="text-fg-muted">
                        {hit.language}
                        {category === undefined ? '' : ` · ${categoryLabel(category, locale)}`}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** Change category of the chosen live words (one confirmation, one step-up code). */
export function MoveDialog({
  rows,
  categories,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly rows: readonly BlockedWordRow[];
  readonly categories: readonly BlockedWordCategory[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations(`${P}.move`);
  const tp = useTranslations(`${P}.problem`);
  const guarded = useGuardedCall();
  const options = useCategoryOptions(categories);
  const [categoryId, setCategoryId] = useState(options[0]?.value ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);

  async function run() {
    if (inFlight.current || categoryId === '') return;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    const answer = await guarded<{ moved: number }>(
      'POST',
      `${BLOCKED_WORDS_PATH}/move`,
      { ids: rows.map((row) => row.id), categoryId },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    if (answer.ok) {
      toast.success(t('done', { count: answer.body.moved }));
      onChanged();
      onClose();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(answer.failure));
  }

  return (
    <Dialog
      open
      title={t('title', { count: rows.length })}
      onClose={busy ? () => undefined : onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button onClick={() => void run()} disabled={busy || rows.length === 0}>
            {busy ? t('working') : t('confirm', { count: rows.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {rows.length === 0 ? <p>{t('none')}</p> : null}
        {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
        <Select
          label={t('category')}
          options={options}
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
        />
      </div>
    </Dialog>
  );
}

/** Remove the chosen live words from the list (the row stays, as Removed, for the audit). */
export function RemoveDialog({
  rows,
  csrfToken,
  onClose,
  onChanged,
}: {
  readonly rows: readonly BlockedWordRow[];
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onChanged: () => void;
}) {
  const t = useTranslations(`${P}.remove`);
  const tp = useTranslations(`${P}.problem`);
  const guarded = useGuardedCall();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const cancel = useRef<HTMLButtonElement | null>(null);

  async function run() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    const answer = await guarded<{ removed: number }>(
      'POST',
      `${BLOCKED_WORDS_PATH}/remove`,
      { ids: rows.map((row) => row.id) },
      csrfToken,
    );
    inFlight.current = false;
    setBusy(false);
    if (answer.ok) {
      toast.success(t('done', { count: answer.body.removed }));
      onChanged();
      onClose();
      return;
    }
    if (isStepUpCancelled(answer)) return;
    if (answer.failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setProblem(problemOf(answer.failure));
  }

  return (
    <Dialog
      open
      title={t('title', { count: rows.length })}
      onClose={busy ? () => undefined : onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            onClick={() => void run()}
            disabled={busy || rows.length === 0}
          >
            {busy ? t('working') : t('confirm', { count: rows.length })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null ? null : <Banner tone="critical">{tp(problem)}</Banner>}
        <p>{rows.length === 0 ? t('none') : t('body', { count: rows.length })}</p>
        {rows.length === 0 ? null : (
          <ul className="flex max-h-64 list-disc flex-col gap-1 overflow-auto ps-5">
            {rows.slice(0, 50).map((row) => (
              <li key={row.id} dir="auto" className="wrap-anywhere">
                {row.word}
              </li>
            ))}
          </ul>
        )}
        {rows.length > 50 ? (
          <p className="text-sm text-fg-muted">{t('more', { count: rows.length - 50 })}</p>
        ) : null}
      </div>
    </Dialog>
  );
}
