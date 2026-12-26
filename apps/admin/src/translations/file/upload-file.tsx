'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  CARD_TABLE,
  Dialog,
  FileButton,
  LinkButton,
  RadioGroup,
  saveFile,
} from '@mondapac/ui';
import { formatNumber } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../api/client.ts';
import { toCsv } from '../../assistant-insights/export-file.ts';
import {
  FileRow,
  ImportFooter,
  ImportSection,
  ImportTiles,
  type Tile,
} from '../../catalog/import/import-parts.tsx';
import { readAsBase64 } from '../../categories/import/import-model.ts';
import { languageLabel } from '../../shared/intl.ts';
import { TRANSLATIONS_HREF, type TranslationLanguage } from '../types.ts';
import {
  FILE_IMPORT_PATH,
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
  /** The drafts that AI wrote have a file of their own: a wrong choice is refused by its columns. */
  const [aiDrafts, setAiDrafts] = useState(false);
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

  async function send(chosen: Chosen, draft: boolean, dryRun: boolean): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(dryRun ? 'checking' : 'saving');
    setProblem(null);
    const answer = await callApi<UploadReport>(
      'POST',
      FILE_IMPORT_PATH,
      { language: language.code, data: chosen.data, asDraft: draft, aiDrafts, dryRun },
      csrfToken,
    );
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
    await send(chosen, asDraft, true);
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
  const outcome =
    report === null
      ? ''
      : report.dryRun
        ? saved === 0
          ? t('result.nothing')
          : report.refused > 0
            ? t('result.some', { count: saved, refused: report.refused })
            : t('result.ready', { count: saved })
        : report.refused > 0
          ? t('result.saved-some', { count: saved, refused: report.refused })
          : t('result.saved', { count: saved });

  return (
    <div className="flex max-w-5xl flex-col gap-6">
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
                  onClick={() => void send(file, asDraft, true)}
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
          {file === null ? null : (
            <FileRow
              name={file.name}
              meta={t('rows', { count: report.rowsRead })}
              action={picker(t('choose.another'))}
            />
          )}
          <Banner tone={report.refused > 0 ? 'attention' : saved === 0 ? 'info' : 'success'}>
            {outcome}
          </Banner>
          {report.dryRun && report.withoutVersions && report.replaced + report.confirmed > 0 ? (
            <Banner tone="attention">{t('without-versions')}</Banner>
          ) : null}
          <ImportTiles tiles={tilesOf(report, number, t)} />
          {report.replaced + report.confirmed + report.newClaims + report.kept + report.doubtful ===
          0 ? null : (
            <ul className="flex list-disc flex-col gap-1 ps-5 text-sm text-fg-secondary">
              {report.replaced === 0 ? null : (
                <li>{t(report.dryRun ? 'replaces' : 'replaced', { count: report.replaced })}</li>
              )}
              {report.confirmed === 0 ? null : (
                <li>{t(report.dryRun ? 'confirms' : 'confirmed', { count: report.confirmed })}</li>
              )}
              {report.newClaims === 0 ? null : (
                <li>{t('new-claims', { count: report.newClaims })}</li>
              )}
              {report.doubtful === 0 ? null : <li>{t('doubtful', { count: report.doubtful })}</li>}
              {report.kept === 0 ? null : <li>{t('kept', { count: report.kept })}</li>}
            </ul>
          )}
          {report.dryRun && !report.aiDrafts ? (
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
                void send(file, value === 'draft', true);
              }}
            />
          ) : null}
          {report.refused === 0 ? null : <RefusedTable report={report} language={language} />}
          <ImportFooter
            end={
              report.dryRun ? (
                <Button
                  disabled={saved === 0 || busy !== null}
                  loading={busy === 'checking'}
                  onClick={() => setConfirming(true)}
                >
                  {t('save', { count: saved })}
                </Button>
              ) : (
                <LinkButton href={back}>{t('open-list')}</LinkButton>
              )
            }
          />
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
                  onClick={() => (file === null ? undefined : void send(file, asDraft, false))}
                >
                  {t('confirm.save')}
                </Button>
              </>
            }
          >
            <p>
              {aiDrafts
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

type Texts = ReturnType<typeof useTranslations<'translations.file'>>;

function tilesOf(
  report: UploadReport,
  number: (value: number) => string,
  t: Texts,
): readonly Tile[] {
  return [
    ...(report.asDraft
      ? [
          {
            label: t(report.aiDrafts ? 'tile.ai-drafts' : 'tile.drafts'),
            value: number(report.drafts),
          },
        ]
      : [
          { label: t('tile.done'), value: number(report.reviewed), tone: 'success' as const },
          {
            label: t('tile.approval'),
            value: number(report.needsApproval),
            note: t('tile.approval-note'),
          },
        ]),
    {
      label: t('tile.same'),
      value: number(report.unchanged + report.empty),
      note: t('tile.same-note', { count: report.empty }),
    },
    {
      label: t('tile.refused'),
      value: number(report.refused),
      ...(report.refused > 0 ? { tone: 'critical' as const } : {}),
    },
  ];
}

/** The refused rows with the reason in words, and the same list as a file for the translator. */
function RefusedTable({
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
    <Card flush>
      <div
        className="max-h-128 overflow-x-auto overflow-y-auto focus-visible:-outline-offset-2!"
        tabIndex={0}
        role="region"
        aria-label={t('refused.caption')}
      >
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('refused.caption')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr className="border-b border-line text-fg-muted">
              <th scope="col" className="w-20 px-4 py-3 text-start font-medium">
                {t('refused.row')}
              </th>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('refused.key')}
              </th>
              <th scope="col" className="px-4 py-3 text-start font-medium">
                {t('refused.reason')}
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {rows.map((row) => (
              <tr key={row.rowNumber} className={CARD_TABLE.row}>
                <th
                  scope="row"
                  className={`${CARD_TABLE.cell} text-start font-normal tabular-nums`}
                >
                  <span className="lg:sr-only">{t('refused.row')} </span>
                  {row.rowNumber}
                </th>
                <td
                  className={`${CARD_TABLE.labelled} break-all font-mono text-sm`}
                  data-label={t('refused.key')}
                >
                  {row.key === '' ? t('refused.no-key') : <bdi>{row.key}</bdi>}
                </td>
                <td
                  className={`${CARD_TABLE.labelled} text-critical-fg`}
                  data-label={t('refused.reason')}
                >
                  {reasonOf(row)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
        <p className="text-sm text-fg-muted">
          {t(report.refused > rows.length ? 'refused.showing-first' : 'refused.showing', {
            shown: rows.length,
            count: report.refused,
          })}
        </p>
        <Button variant="secondary" onClick={download}>
          {report.refused > rows.length
            ? t('refused.download-first', { shown: rows.length })
            : t('refused.download')}
        </Button>
      </div>
    </Card>
  );
}
