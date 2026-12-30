'use client';

import {
  BackLink,
  Banner,
  Button,
  Dialog,
  FileButton,
  Icon,
  type IconName,
  LinkButton,
  RadioGroup,
  saveFile,
} from '@mondapac/ui';
import { formatNumber } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { toCsv } from '../../assistant-insights/export-file.ts';
import { ImportSection } from '../../catalog/import/import-parts.tsx';
import { readAsBase64 } from '../../categories/import/import-model.ts';
import { languageLabel } from '../../shared/intl.ts';
import { TRANSLATIONS_HREF, type TranslationLanguage } from '../types.ts';
import {
  FILE_IMPORT_PATH,
  holdsAiDrafts,
  MAX_FILE_BYTES,
  problemOf,
  savedIn,
  type RefusedRow,
  type UploadProblem,
  type UploadReport,
} from './file-model.ts';

const ACCEPT = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface Chosen {
  readonly name: string;
  /** The file as base64: the check and the save send the same bytes. */
  readonly data: string;
}

/**
 * Content › Translations › Upload a translator file (translation plan 0.6): choose the file, see
 * what it would do (nothing is saved), then save it. A row a check refuses is left out and listed
 * with its reason; the other rows can still be saved.
 */
export function UploadTranslatorFile({
  language,
  csrfToken,
}: {
  readonly language: TranslationLanguage;
  readonly csrfToken: string;
}) {
  const t = useTranslations('translations.file');
  const locale = useLocale();
  const number = (value: number) => formatNumber(value, locale);
  const [file, setFile] = useState<Chosen | null>(null);
  /** The drafts that AI wrote have a file of their own, with other columns. */
  const [aiDrafts, setAiDrafts] = useState(false);
  /** The page chose AI drafts itself, because the file has the columns of one. */
  const [recognised, setRecognised] = useState(false);
  const [asDraft, setAsDraft] = useState(false);
  const [report, setReport] = useState<UploadReport | null>(null);
  const [busy, setBusy] = useState<'checking' | 'saving' | null>(null);
  const [problem, setProblem] = useState<UploadProblem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const working = useRef(false);
  const problemBox = useRef<HTMLDivElement | null>(null);
  const input = useRef<HTMLInputElement | null>(null);
  const result = useRef<HTMLDivElement | null>(null);
  const back = `${TRANSLATIONS_HREF}?language=${language.code}`;

  const fail = (failure: ApiFailure, saving: boolean): void => {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    setReport(null);
    setProblem(problemOf(failure, saving));
  };

  async function send(
    chosen: Chosen,
    {
      draft = asDraft,
      ai = aiDrafts,
      dryRun,
    }: { readonly draft?: boolean; readonly ai?: boolean; readonly dryRun: boolean },
  ): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(dryRun ? 'checking' : 'saving');
    setProblem(null);
    const post = (asAi: boolean) =>
      callApi<UploadReport>(
        'POST',
        FILE_IMPORT_PATH,
        { language: language.code, data: chosen.data, asDraft: draft, aiDrafts: asAi, dryRun },
        csrfToken,
      );
    let answer = await post(ai);
    // A file of AI drafts sent as a translator's work is checked as what it is. Never the other way:
    // that a person did the work is for the person to say.
    if (!answer.ok && dryRun && !ai && holdsAiDrafts(answer.failure, language.englishName)) {
      const second = await post(true);
      if (second.ok) {
        setAiDrafts(true);
        setRecognised(true);
      }
      // No file of AI drafts either: the first refusal names the columns the person can look for.
      if (second.ok || second.failure.code !== answer.failure.code) answer = second;
    }
    working.current = false;
    setBusy(null);
    setConfirming(false);
    if (answer.ok) setReport(answer.body);
    else fail(answer.failure, !dryRun);
  }

  async function onFiles(files: FileList | null) {
    const picked = files?.[0];
    if (picked === undefined || working.current) return;
    setReport(null);
    setProblem(null);
    setFile(null);
    if (picked.size > MAX_FILE_BYTES) {
      setProblem({ key: 'too-large', again: false });
      return;
    }
    const data = await readAsBase64(picked);
    // The same file can be chosen again after it was corrected: an input that keeps it stays silent.
    if (input.current !== null) input.current.value = '';
    if (data === null || data === '') {
      setProblem({ key: 'unreadable', again: false });
      return;
    }
    const chosen = { name: picked.name, data };
    setFile(chosen);
    // The page's own choice was for the last file only.
    const ai = aiDrafts && !recognised;
    setAiDrafts(ai);
    setRecognised(false);
    await send(chosen, { ai, dryRun: true });
  }

  // The step that replaces the one the person was on takes the focus.
  const step = report === null ? 'choose' : report.dryRun ? 'checked' : 'saved';
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current !== step && step !== 'choose') result.current?.focus();
    shown.current = step;
  }, [step]);
  // A failed check or save takes away the step the person was on, so its reason takes the focus.
  useEffect(() => {
    if (problem !== null) problemBox.current?.focus();
  }, [problem]);

  const picker = (text: string) => (
    <FileButton
      accept={ACCEPT}
      inputRef={input}
      onFiles={(files) => void onFiles(files)}
      disabled={busy !== null}
    >
      {text}
    </FileButton>
  );
  const saved = report === null ? 0 : savedIn(report);
  const { title, detail } =
    report === null ? { title: '', detail: null } : outcomeOf(report, saved, t);
  const switched = recognised && report?.dryRun === true ? t('recognised') : null;
  const outcome = [title, [detail, switched].filter(Boolean).join(' ')].filter(Boolean).join('. ');

  return (
    <div className="flex flex-col gap-6">
      <BackLink href={back} label={t('back')} />
      {problem === null ? null : (
        <div ref={problemBox} tabIndex={-1} className="outline-none!">
          <Banner tone="critical">
            {t(`problem.${problem.key}`, {
              language: languageLabel(language, locale),
              columns: problem.columns ?? '',
              row: problem.row ?? 0,
              size: MAX_FILE_BYTES / (1024 * 1024),
            })}
            {problem.again && file !== null ? (
              <>
                {' '}
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={() => void send(file, { dryRun: true })}
                >
                  {t('check-again')}
                </button>
              </>
            ) : null}
          </Banner>
        </div>
      )}

      {report === null ? (
        <ImportSection
          title={t('choose.title', { language: languageLabel(language, locale) })}
          sub={t('choose.sub')}
        >
          <RadioGroup
            legend={t('kind.legend')}
            name="translator-file-kind"
            value={aiDrafts ? 'ai' : 'translator'}
            disabled={busy !== null}
            options={[
              {
                value: 'translator',
                label: t('kind.translator'),
                help: t('kind.translator-help'),
              },
              { value: 'ai', label: t('kind.ai'), help: t('kind.ai-help') },
            ]}
            onChange={(value) => {
              setAiDrafts(value === 'ai');
              setRecognised(false);
              // The other kind of file has other columns: the last file and its refusal are over.
              setFile(null);
              setProblem(null);
            }}
          />
          <div>{picker(t('choose.button'))}</div>
          <p className="text-sm text-fg-muted">
            {busy === 'checking' && file !== null
              ? t('checking', { name: file.name })
              : t('choose.limits', { size: MAX_FILE_BYTES / (1024 * 1024) })}
          </p>
        </ImportSection>
      ) : (
        <div ref={result} tabIndex={-1} className="flex flex-col gap-6 outline-none!">
          <section className="overflow-hidden rounded-lg border border-line bg-surface">
            {file === null ? null : (
              <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
                <Icon name="file" className="size-5 shrink-0 text-fg-muted" />
                <div className="flex min-w-0 flex-1 basis-48 flex-col">
                  <span className="break-words text-sm font-semibold text-fg">
                    <bdi>{file.name}</bdi>
                  </span>
                  <span className="text-sm text-fg-muted">
                    {t(report.aiDrafts ? 'kind.ai' : 'kind.translator')}
                    {' · '}
                    {t('rows', { count: report.rowsRead })}
                  </span>
                </div>
                {picker(t('choose.another'))}
              </div>
            )}
            <div className="flex items-start gap-3 p-5">
              <OutcomeIcon
                tone={report.refused > 0 ? 'attention' : saved === 0 ? 'info' : 'success'}
              />
              <div className="flex min-w-0 flex-col gap-1">
                <h2 className="text-lg font-semibold text-fg">{title}</h2>
                {detail === null ? null : <p className="text-sm text-fg-secondary">{detail}</p>}
              </div>
            </div>
            <Counts counts={countsOf(report, number, t)} />
            <Notes report={report} recognised={recognised} />
            {report.dryRun && !report.aiDrafts ? (
              <div className="border-t border-line p-5">
                <RadioGroup
                  legend={t('mode.legend')}
                  name="translator-file-mode"
                  value={asDraft ? 'draft' : 'use'}
                  disabled={busy === 'saving' || file === null}
                  options={[
                    { value: 'use', label: t('mode.use'), help: t('mode.use-help') },
                    { value: 'draft', label: t('mode.draft'), help: t('mode.draft-help') },
                  ]}
                  onChange={(value) => {
                    // The radios stay enabled during a check, so the keyboard focus stays on them.
                    if (file === null || working.current) return;
                    setAsDraft(value === 'draft');
                    void send(file, { draft: value === 'draft', dryRun: true });
                  }}
                />
              </div>
            ) : null}
            {report.dryRun && saved === 0 ? null : (
              <div className="flex justify-end border-t border-line px-5 py-4">
                {report.dryRun ? (
                  <Button
                    disabled={busy !== null}
                    loading={busy === 'checking'}
                    onClick={() => setConfirming(true)}
                  >
                    {t('save', { count: saved })}
                  </Button>
                ) : (
                  <LinkButton href={back}>{t('open-list')}</LinkButton>
                )}
              </div>
            )}
          </section>
          {report.refused === 0 ? null : <RefusedRows report={report} language={language} />}
          <Dialog
            open={confirming}
            title={t('confirm.title', { count: saved, language: languageLabel(language, locale) })}
            onClose={() => (busy === null ? setConfirming(false) : undefined)}
            actions={
              <>
                <Button
                  variant="secondary"
                  disabled={busy !== null}
                  onClick={() => setConfirming(false)}
                >
                  {t('confirm.cancel')}
                </Button>
                <Button
                  loading={busy === 'saving'}
                  onClick={() => (file === null ? undefined : void send(file, { dryRun: false }))}
                >
                  {t('confirm.save')}
                </Button>
              </>
            }
          >
            <p>
              {report.aiDrafts
                ? t('confirm.ai')
                : asDraft
                  ? t('confirm.draft')
                  : language.state === 'published'
                    ? t('confirm.published')
                    : t('confirm.unpublished', { language: languageLabel(language, locale) })}
            </p>
            {report.replaced === 0 ? null : (
              <p className="mt-2">{t('replaces', { count: report.replaced })}</p>
            )}
            {report.confirmed === 0 ? null : (
              <p className="mt-2">{t('confirms', { count: report.confirmed })}</p>
            )}
            <p className="mt-2 text-sm text-fg-muted" role="status">
              {busy === 'saving' ? t('saving') : ''}
            </p>
          </Dialog>
        </div>
      )}
      <p className="sr-only" role="status">
        {busy === null ? outcome : busy === 'checking' ? t('announce.checking') : ''}
      </p>
    </div>
  );
}

/** From here on the list of refused rows is higher than its box, so the keyboard has to reach it. */
const SCROLLS_FROM = 3;

type Texts = ReturnType<typeof useTranslations<'translations.file'>>;

/** What the check found or the save did: one line, and what it means for the person. */
function outcomeOf(
  report: UploadReport,
  saved: number,
  t: Texts,
): { readonly title: string; readonly detail: string | null } {
  const refused = report.refused;
  if (report.dryRun) {
    if (saved === 0) {
      return {
        title: t('result.nothing'),
        detail:
          refused > 0
            ? t('result.nothing-refused', { refused })
            : report.kept > 0
              ? t('result.nothing-kept')
              : t('result.nothing-new'),
      };
    }
    return {
      title: t('result.ready', { count: saved }),
      detail: refused > 0 ? t('result.some', { refused }) : t('result.all'),
    };
  }
  const parts = [
    ...(refused > 0 ? [t('result.saved-some', { refused })] : []),
    ...(report.asDraft && saved > 0
      ? [t(report.aiDrafts ? 'result.saved-ai' : 'result.saved-drafts')]
      : []),
  ];
  return {
    title: t('result.saved', { count: saved }),
    detail: parts.length === 0 ? null : parts.join(' '),
  };
}

const OUTCOME: Readonly<
  Record<'success' | 'attention' | 'info', { readonly icon: IconName; readonly look: string }>
> = {
  success: { icon: 'check', look: 'bg-success-bg text-success-fg' },
  attention: { icon: 'alert-triangle', look: 'bg-attention-bg text-attention-fg' },
  info: { icon: 'info', look: 'bg-info-banner text-info-fg' },
};

function OutcomeIcon({ tone }: { readonly tone: keyof typeof OUTCOME }) {
  const { icon, look } = OUTCOME[tone];
  return (
    <span
      aria-hidden="true"
      className={`flex size-10 shrink-0 items-center justify-center rounded-full ${look}`}
    >
      <Icon name={icon} className="size-5" />
    </span>
  );
}

interface Count {
  readonly label: string;
  readonly value: string;
  readonly look?: string;
  readonly note?: string;
}

/** The counts side by side; on a phone one line each. */
function Counts({ counts }: { readonly counts: readonly Count[] }) {
  return (
    <dl
      className={`grid gap-px border-t border-line bg-line ${counts.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-4'}`}
    >
      {counts.map((count) => (
        <div
          key={count.label}
          className="grid grid-cols-[1fr_auto] content-start items-center gap-x-4 bg-surface px-5 py-3 md:grid-cols-1 md:py-4"
        >
          <dt className="text-sm text-fg-secondary">{count.label}</dt>
          <dd
            className={`text-lg font-semibold tabular-nums md:text-2xl ${count.look ?? 'text-fg'}`}
          >
            {count.value}
          </dd>
          {count.note === undefined ? null : (
            <dd className="col-span-full text-xs text-fg-muted">{count.note}</dd>
          )}
        </div>
      ))}
    </dl>
  );
}

function countsOf(
  report: UploadReport,
  number: (value: number) => string,
  t: Texts,
): readonly Count[] {
  return [
    ...(report.aiDrafts
      ? [
          { label: t('tile.ai-drafts'), value: number(report.drafts) },
          {
            label: t('tile.doubtful'),
            value: number(report.doubtful),
            ...(report.doubtful > 0
              ? { look: 'text-attention-fg', note: t('tile.doubtful-note') }
              : {}),
          },
          {
            label: t('tile.human-review'),
            value: number(report.needHumanReview),
            ...(report.needHumanReview > 0 ? { note: t('tile.human-review-note') } : {}),
          },
        ]
      : report.asDraft
        ? [{ label: t('tile.drafts'), value: number(report.drafts) }]
        : [
            { label: t('tile.done'), value: number(report.reviewed) },
            {
              label: t('tile.approval'),
              value: number(report.needsApproval),
              note: t('tile.approval-note'),
            },
          ]),
    {
      label: t('tile.same'),
      value: number(report.unchanged + report.empty),
      ...(report.empty > 0 ? { note: t('tile.same-note', { count: report.empty }) } : {}),
    },
    {
      label: t('tile.refused'),
      value: number(report.refused),
      ...(report.refused > 0 ? { look: 'text-critical-fg' } : {}),
    },
  ];
}

/** What else the person should know before the save, or after it. Nothing when there is nothing. */
function Notes({
  report,
  recognised,
}: {
  readonly report: UploadReport;
  readonly recognised: boolean;
}) {
  const t = useTranslations('translations.file');
  const { dryRun, replaced, confirmed, newClaims, kept } = report;
  const notes: readonly { readonly text: string; readonly warning?: true }[] = [
    ...(recognised && dryRun ? [{ text: t('recognised') }] : []),
    ...(dryRun && report.withoutVersions && replaced + confirmed > 0
      ? [{ text: t('without-versions'), warning: true as const }]
      : []),
    ...(replaced > 0 ? [{ text: t(dryRun ? 'replaces' : 'replaced', { count: replaced }) }] : []),
    ...(confirmed > 0
      ? [{ text: t(dryRun ? 'confirms' : 'confirmed', { count: confirmed }) }]
      : []),
    ...(newClaims > 0
      ? [{ text: t('new-claims', { count: newClaims }), warning: true as const }]
      : []),
    ...(kept > 0 ? [{ text: t('kept', { count: kept }) }] : []),
  ];
  if (notes.length === 0) return null;
  const warningsFirst = [
    ...notes.filter((note) => note.warning),
    ...notes.filter((note) => !note.warning),
  ];
  return (
    <ul className="flex flex-col gap-3 border-t border-line p-5 text-sm text-fg-secondary">
      {warningsFirst.map(({ text, warning }) => (
        <li key={text} className="flex items-start gap-2">
          <Icon
            name={warning ? 'alert-triangle' : 'info'}
            className={`mt-0.5 size-4 shrink-0 ${warning ? 'text-attention-fg' : 'text-fg-muted'}`}
          />
          <span className="min-w-0">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** The refused rows with the reason in words, and the same list as a file for the translator. */
function RefusedRows({
  report,
  language,
}: {
  readonly report: UploadReport;
  readonly language: TranslationLanguage;
}) {
  const t = useTranslations('translations.file');
  const checks = useTranslations('translations.problem');
  // Rows with a wrong key or fingerprint are refused first, the texts after them: shown in file order.
  const rows = [...report.refusedRows].sort((a, b) => a.rowNumber - b.rowNumber);
  const reasonOf = (row: RefusedRow): string => {
    const named = (row.problems ?? []).map((each) => {
      const key = each.code.replace('.', '-');
      return checks.has(key) ? checks(key, { name: each.detail ?? '' }) : each.code;
    });
    if (named.length > 0) return named.join(' ');
    return t.has(`refused.code.${row.code}`) ? t(`refused.code.${row.code}`) : row.code;
  };
  const download = () => {
    const bytes = toCsv(
      [t('refused.row'), t('refused.key'), t('refused.reason')],
      rows.map((row) => [row.rowNumber, row.key, reasonOf(row)]),
    );
    saveFile(
      new Blob([bytes as BlobPart], { type: 'text/csv;charset=utf-8' }),
      `translations-${language.code}-refused-rows.csv`,
    );
  };
  return (
    <section className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
        <div className="flex min-w-0 flex-1 basis-48 flex-col">
          <h2 className="font-semibold text-fg">{t('refused.caption')}</h2>
          <p className="text-sm text-fg-muted">
            {t(
              report.refused > rows.length
                ? 'refused.showing-first'
                : report.dryRun
                  ? 'refused.showing'
                  : 'refused.shown-saved',
              {
                shown: rows.length,
                count: report.refused,
              },
            )}
          </p>
        </div>
        <Button variant="secondary" onClick={download}>
          {report.refused > rows.length
            ? t('refused.download-first', { shown: rows.length })
            : t('refused.download')}
        </Button>
      </div>
      <div
        className="max-h-120 overflow-y-auto focus-visible:-outline-offset-2!"
        {...(rows.length > SCROLLS_FROM
          ? { tabIndex: 0, role: 'region', 'aria-label': t('refused.caption') }
          : {})}
      >
        <ul aria-label={t('refused.caption')} className="divide-y divide-line">
          {rows.map((row) => (
            <li
              key={row.rowNumber}
              className="grid gap-x-4 gap-y-1 px-5 py-3 text-sm md:grid-cols-[6rem_1fr]"
            >
              <span className="tabular-nums text-fg-muted">
                {t('refused.row')} {row.rowNumber}
              </span>
              <div className="flex min-w-0 flex-col gap-1">
                <span className="break-words text-fg">{reasonOf(row)}</span>
                <span className="break-all font-mono text-xs text-fg-muted">
                  {row.key === '' ? t('refused.no-key') : <bdi>{row.key}</bdi>}
                </span>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
