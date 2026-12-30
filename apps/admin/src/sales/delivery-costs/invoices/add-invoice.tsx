'use client';

import {
  Banner,
  Button,
  CARD_TABLE,
  FileButton,
  LinkButton,
  Select,
  RadioGroup,
  TextField,
  flashToast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../../../api/client.ts';
import { FileRow, ImportSection } from '../../../catalog/import/import-parts.tsx';
import { readAsBase64 } from '../../../categories/import/import-model.ts';
import { numberFormat } from '../../../shared/intl.ts';
import { formatMinor } from '../../../shipping/money.ts';
import {
  DATE_FORMATS,
  GST_CHOICES,
  MAX_FILE_BYTES,
  NUMBER_MAX,
  ROLES,
  addProblemOf,
  columnOf,
  draftOf,
  gstNotStated,
  kindsOf,
  mappingOf,
  missingOf,
  totalMinorOf,
  withGst,
  withRole,
  type AddProblem,
  type AddedInvoice,
  type Draft,
  type FileAnswer,
  type HeadField,
  type Role,
} from './add-model.ts';
import { useFleetName } from '../use-fleet-name.ts';
import {
  API_FILE_COLUMNS,
  API_INVOICES,
  CHARGE_KINDS,
  invoicePath,
  rowsOf,
} from './invoice-types.ts';

const ACCEPT =
  '.csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface ChosenFile {
  readonly name: string;
  /** The file as base64: both steps send it, and it is stored nowhere. */
  readonly data: string;
}

/**
 * Delivery costs › Invoices › Add invoice (delivery cost report, PR 3.4). First the courier, the
 * number, the day, the total and the file; then what each column of the file is. The panel shows the
 * names of the columns and the API's masked look at the first row, never the file's own text, and
 * the choices are remembered for the courier's next file. A row left out of the invoice (the file's
 * own total) is shown before the check page opens.
 */
export function AddInvoice({
  fleets,
  currency,
  today,
  csrfToken,
}: {
  /** The couriers an invoice can be added for in this Market. */
  readonly fleets: readonly string[];
  /** The Market's currency: the total is typed in it. */
  readonly currency: string;
  /** The Market's day: the day of an invoice is today at the latest. */
  readonly today: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('delivery-costs.invoices.add');
  const tk = useTranslations('delivery-costs.invoices.lines.kind');
  const locale = useLocale();
  const router = useRouter();
  const fleetName = useFleetName();
  const [head, setHead] = useState({ fleet: '', number: '', issuedOn: '', total: '' });
  const [errors, setErrors] = useState<Readonly<Partial<Record<HeadField | 'file', string>>>>({});
  const [file, setFile] = useState<ChosenFile | null>(null);
  const [answer, setAnswer] = useState<FileAnswer | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tried, setTried] = useState(false);
  const [added, setAdded] = useState<AddedInvoice | null>(null);
  const [problem, setProblem] = useState<AddProblem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const step = added !== null ? 'added' : answer === null ? 'details' : 'columns';
  const region = useRef<HTMLDivElement>(null);
  const shown = useRef(step);

  // A step that replaces the one a person was on takes the focus with it.
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    region.current?.focus();
  }, [step]);

  const set = (field: keyof typeof head, value: string) => {
    setHead((now) => ({ ...now, [field]: value }));
    const name = field === 'total' ? 'totalMinor' : field;
    setErrors((now) => ({ ...now, [name]: undefined }));
  };

  /** One request at a time; a refusal is told on the page, on its field when it has one. */
  async function post<T>(path: string, body: unknown): Promise<T | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>('POST', path, body, csrfToken);
    busy.current = false;
    setPending(false);
    if (result.ok) return result.body;
    refuse(result.failure);
    return null;
  }

  function refuse(failure: ApiFailure) {
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return;
    }
    const next = addProblemOf(failure, rowsOf(failure));
    if (next.kind === 'fields') {
      setErrors(next.fields);
      setAnswer(null);
      return;
    }
    setProblem(next);
  }

  async function choose(files: FileList | null) {
    const picked = files?.[0];
    if (picked === undefined) return;
    setProblem(null);
    setErrors((now) => ({ ...now, file: undefined }));
    if (picked.size > MAX_FILE_BYTES) {
      setProblem({ kind: 'file', code: 'too-large' });
      return;
    }
    const data = await readAsBase64(picked);
    if (data === null || data === '') {
      setProblem({ kind: 'file', code: data === null ? 'unreadable' : 'empty' });
      return;
    }
    setFile({ name: picked.name, data });
  }

  async function readColumns() {
    const number = head.number.trim();
    const next = {
      ...(head.fleet === '' ? { fleet: 'invalid' } : {}),
      ...(number === '' ? { number: 'required' } : {}),
      ...(head.issuedOn === ''
        ? { issuedOn: 'format' }
        : head.issuedOn > today
          ? { issuedOn: 'future' }
          : {}),
      ...(totalMinorOf(head.total, currency) === null ? { totalMinor: 'format' } : {}),
      ...(file === null ? { file: 'required' } : {}),
    };
    setErrors(next);
    if (Object.keys(next).length > 0 || file === null) return;
    const read = await post<FileAnswer>(API_FILE_COLUMNS, { fleet: head.fleet, data: file.data });
    if (read === null) return;
    setTried(false);
    setAnswer(read);
    setDraft(draftOf(read));
  }

  async function setRole(index: number, role: Role | null) {
    if (answer === null || draft === null || file === null) return;
    const next = withRole(draft, index, role);
    if (role !== 'kind' || answer.kinds?.column === index) {
      setDraft(next);
      return;
    }
    // The words of the type column are asked for once it is chosen.
    const read = await post<FileAnswer>(API_FILE_COLUMNS, {
      fleet: head.fleet,
      data: file.data,
      kindColumn: index,
    });
    if (read === null) return;
    setAnswer({ ...answer, kinds: read.kinds });
    setDraft({ ...next, kinds: kindsOf(read) });
  }

  async function check() {
    if (answer === null || draft === null || file === null) return;
    setTried(true);
    if (missingOf(draft, answer).length > 0) return;
    const result = await post<AddedInvoice>(API_INVOICES, {
      fleet: head.fleet,
      number: head.number.trim(),
      issuedOn: head.issuedOn,
      totalMinor: totalMinorOf(head.total, currency),
      data: file.data,
      mapping: mappingOf(draft, answer),
    });
    if (result === null) return;
    if (result.skipped.length > 0) {
      setAdded(result);
      return;
    }
    flashToast('success', t('done', { count: result.lineCount }));
    router.push(invoicePath(result.id));
  }

  const errorOf = (field: HeadField | 'file') => {
    const code = errors[field];
    if (code === undefined) return undefined;
    const key = `error.${field}.${code}`;
    return t.has(key) ? t(key) : t(`error.${field}.other`);
  };
  const count = (value: number) => numberFormat(locale, {}).format(value);
  const missing = draft === null || answer === null ? [] : missingOf(draft, answer);
  const words =
    draft === null || columnOf(draft, 'kind') === null ? [] : (answer?.kinds?.words ?? []);

  return (
    <div ref={region} tabIndex={-1} className="flex max-w-3xl flex-col gap-4 outline-none">
      {problem === null ? null : (
        <div role="alert">
          <Problem problem={problem} />
        </div>
      )}

      {step === 'details' ? (
        <ImportSection title={t('details.title')}>
          <form
            className="flex flex-col gap-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void readColumns();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Select
                label={t('details.fleet')}
                value={head.fleet}
                placeholder={t('details.fleet-choose')}
                options={fleets.map((value) => ({ value, label: fleetName(value) }))}
                error={errorOf('fleet')}
                onChange={(event) => set('fleet', event.target.value)}
              />
              <TextField
                label={t('details.number')}
                value={head.number}
                maxLength={NUMBER_MAX}
                autoComplete="off"
                error={errorOf('number')}
                onChange={(event) => set('number', event.target.value)}
              />
              <TextField
                label={t('details.issued')}
                type="date"
                max={today}
                value={head.issuedOn}
                error={errorOf('issuedOn')}
                onChange={(event) => set('issuedOn', event.target.value)}
              />
              <TextField
                label={t('details.total', { currency })}
                autoComplete="off"
                value={head.total}
                help={t('details.total-help')}
                error={errorOf('totalMinor')}
                onChange={(event) => set('total', event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              {file === null ? null : <FileRow name={file.name} meta={t('file.ready')} />}
              <div className="flex flex-wrap items-center gap-3">
                <FileButton accept={ACCEPT} onFiles={(files) => void choose(files)}>
                  {t(file === null ? 'file.choose' : 'file.another')}
                </FileButton>
                <span className="text-sm text-fg-muted">{t('file.limits')}</span>
              </div>
              {errors.file === undefined ? null : (
                <p role="alert" className="text-sm text-critical-fg">
                  {errorOf('file')}
                </p>
              )}
            </div>
            <div className="flex justify-end">
              <Button type="submit" loading={pending}>
                {t('details.next')}
              </Button>
            </div>
          </form>
        </ImportSection>
      ) : null}

      {step === 'columns' && answer !== null && draft !== null ? (
        <ImportSection
          title={t('columns.title')}
          sub={t(answer.layout === null ? 'columns.sub' : 'columns.sub-known', {
            fleet: fleetName(head.fleet),
            rows: count(answer.rowCount),
          })}
        >
          <div className="overflow-x-auto">
            <table className={CARD_TABLE.table}>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {(['column', 'first', 'use'] as const).map((key) => (
                    <th key={key} scope="col" className="px-4 py-3 text-start font-medium">
                      {t(`columns.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {answer.columns.map((column) => {
                  const name =
                    column.name === ''
                      ? t('columns.unnamed', { n: column.index + 1 })
                      : column.name;
                  return (
                    <tr key={column.index} className={`${CARD_TABLE.row} max-md:px-0`}>
                      <td className={`${CARD_TABLE.cell} font-medium wrap-anywhere`}>
                        <bdi>{name}</bdi>
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('columns.first')}>
                        <span className={column.hint === null ? 'text-fg-muted' : ''}>
                          {column.hint ?? t(`columns.sample.${column.sample}`)}
                        </span>
                      </td>
                      <td className={CARD_TABLE.labelled} data-label={t('columns.use')}>
                        <Select
                          label={t('columns.use-of', { name })}
                          hideLabel
                          className="min-w-0 md:min-w-44"
                          value={draft.roles[column.index] ?? ''}
                          disabled={pending}
                          placeholder={t('role.none')}
                          options={ROLES.filter(
                            (role) => role !== 'gst' || draft.gst !== 'none',
                          ).map((role) => ({ value: role, label: t(`role.${role}`) }))}
                          onChange={(event) =>
                            void setRole(
                              column.index,
                              ROLES.find((role) => role === event.target.value) ?? null,
                            )
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {columnOf(draft, 'date') === null ? null : (
            <Select
              label={t('date-format.label')}
              value={draft.dateFormat ?? ''}
              placeholder={t('date-format.choose')}
              options={DATE_FORMATS.map((value) => ({ value, label: t(`date-format.${value}`) }))}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  dateFormat: DATE_FORMATS.find((value) => value === event.target.value) ?? null,
                })
              }
            />
          )}

          {words.length === 0 ? null : (
            <fieldset className="m-0 flex min-w-0 flex-col gap-3 border-0 p-0">
              <legend className="mb-3 p-0 font-semibold text-fg">{t('kinds.title')}</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {words.map(({ word }) => (
                  <Select
                    key={word}
                    label={word === '' ? t('kinds.blank') : word}
                    value={draft.kinds[word] ?? ''}
                    placeholder={t('kinds.choose')}
                    options={CHARGE_KINDS.map((value) => ({ value, label: tk(value) }))}
                    onChange={(event) => {
                      const kind = CHARGE_KINDS.find((value) => value === event.target.value);
                      if (kind === undefined) return;
                      setDraft({ ...draft, kinds: { ...draft.kinds, [word]: kind } });
                    }}
                  />
                ))}
              </div>
            </fieldset>
          )}

          <RadioGroup
            legend={t('gst.label')}
            name="gst"
            value={draft.gst ?? ''}
            options={GST_CHOICES.map((value) => ({
              value,
              label: t(`gst.${value}`),
              help: t(`gst.${value}-help`),
            }))}
            onChange={(value) => {
              const gst = GST_CHOICES.find((choice) => choice === value);
              if (gst !== undefined) setDraft(withGst(draft, gst));
            }}
          />
          {gstNotStated(draft) ? <Banner tone="info">{t('gst.not-stated')}</Banner> : null}

          {tried && missing.length > 0 ? (
            <div role="alert">
              <Banner tone="attention" title={t('missing.title')}>
                <ul className="m-0 list-disc ps-5">
                  {missing.map((key) => (
                    <li key={key}>{t(`missing.${key}`)}</li>
                  ))}
                </ul>
              </Banner>
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setProblem(null);
                setAnswer(null);
              }}
            >
              {t('columns.back')}
            </Button>
            <Button loading={pending} onClick={() => void check()}>
              {t('columns.check')}
            </Button>
          </div>
        </ImportSection>
      ) : null}

      {added === null ? null : (
        <ImportSection title={t('added.title', { number: head.number.trim() })}>
          <p>{t('done', { count: added.lineCount })}</p>
          <Banner tone="info" title={t('added.skipped', { count: added.skipped.length })}>
            <ul className="m-0 list-disc ps-5">
              {added.skipped.slice(0, 20).map(({ rowNumber, reason }) => (
                <li key={rowNumber}>{t(`added.${reason}`, { row: rowNumber })}</li>
              ))}
              {added.skipped.length > 20 ? (
                <li>{t('more-rows', { count: added.skipped.length - 20 })}</li>
              ) : null}
            </ul>
          </Banner>
          <p className="text-sm text-fg-muted">
            {t('added.sum', {
              amount: formatMinor(totalMinorOf(head.total, currency) ?? '0', currency, locale),
            })}
          </p>
          <div className="flex justify-end">
            <LinkButton href={invoicePath(added.id)}>{t('added.open')}</LinkButton>
          </div>
        </ImportSection>
      )}
    </div>
  );
}

function Problem({ problem }: { readonly problem: AddProblem }) {
  const t = useTranslations('delivery-costs.invoices.add');
  if (problem.kind === 'rows') {
    const more = problem.count - problem.rows.length;
    return (
      <Banner tone="critical" title={t('problem.rows', { count: problem.count })}>
        <ul className="m-0 list-disc ps-5">
          {problem.rows.map(({ rowNumber, code }) => {
            const key = `row.${code}`;
            return (
              <li key={rowNumber}>
                {t('row.line', { row: rowNumber, why: t(t.has(key) ? key : 'row.other') })}
              </li>
            );
          })}
          {more > 0 ? <li>{t('more-rows', { count: more })}</li> : null}
        </ul>
      </Banner>
    );
  }
  return (
    <Banner tone="critical">
      {problem.kind === 'file' ? t(`file-problem.${problem.code}`) : t(`problem.${problem.kind}`)}
    </Banner>
  );
}
