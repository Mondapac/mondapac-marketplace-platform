'use client';

import {
  Badge,
  Banner,
  Button,
  LinkButton,
  RadioGroup,
  SettingRow,
  SettingsPage,
  SettingsSection,
  TextField,
  toast,
  useConfirm,
  type BadgeTone,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { formatDay, formatInstant } from '../catalog/format.ts';
import {
  EARLIEST_DAY,
  EMPTY_REPORT,
  asksDate,
  reportErrorsOf,
  reportProblemOf,
  type ReportErrors,
  type ReportForm,
} from './report-model.ts';
import {
  GST_REPORT_PATH,
  GST_REPORT_WITHDRAW_PATH,
  type GstAnswer,
  type GstReport,
  type GstStatusView,
} from './types.ts';

const STATE_TONE: Readonly<Record<GstAnswer['state'], BadgeTone>> = {
  settled: 'success',
  differs: 'attention',
  'not-checked': 'neutral',
};

const REPORT_TONE: Readonly<Record<GstReport['status'], BadgeTone>> = {
  open: 'info',
  matched: 'success',
  recorded: 'success',
  'turned-down': 'attention',
  withdrawn: 'neutral',
};

/**
 * Settings › Store › GST status (tax section PR 4.1; ADR-0073 decision 2.6): the status Mondapac
 * uses, whether the business register agrees, and the form with which the owner reports a change. A
 * report has no effect until the register shows the same status or Mondapac has checked a document.
 */
export function GstStatus({
  view,
  today,
  supportEmail,
  csrfToken,
}: {
  readonly view: GstStatusView;
  /** Today on the seller's clock, `YYYY-MM-DD`. */
  readonly today: string;
  /** Empty shows no address. */
  readonly supportEmail: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('gst-status');
  const locale = useLocale();
  const router = useRouter();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const { answer, report, zone } = view;
  const open = report?.status === 'open' ? report : null;
  const reportRef = useRef<HTMLDivElement>(null);
  const acted = useRef(false);
  const shown = `${report?.id}:${report?.status}`;
  // What was pressed is gone once the page has the newest report, so the focus goes to that report.
  useEffect(() => {
    if (acted.current) reportRef.current?.focus();
    acted.current = false;
  }, [shown]);

  /** One request at a time; null once the page is being left for the sign-in. */
  async function post<T>(path: string, body: unknown): Promise<ApiResult<T> | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await callApi<T>('POST', path, body, csrfToken);
    busy.current = false;
    setPending(false);
    if (!result.ok && result.failure.status === 401) {
      window.location.assign('/session-ended');
      return null;
    }
    return result;
  }

  /** The field errors of a refusal; the rest shows where the button was pressed. */
  function refused(
    at: Problem['at'],
    result: Extract<ApiResult<unknown>, { ok: false }>,
  ): ReportErrors {
    const { field, key, reload } = reportProblemOf(result.failure);
    if (key !== undefined) setProblem({ at, key });
    // Its form goes away: the focus follows to the report that is open.
    if (key === 'open-exists') acted.current = true;
    if (reload) router.refresh();
    return field ?? {};
  }

  async function send(form: ReportForm): Promise<ReportErrors> {
    const result = await post<GstReport>(GST_REPORT_PATH, {
      registered: form.registered,
      ...(asksDate(answer, form.registered) ? { effectiveFrom: form.from } : {}),
    });
    if (result === null) return {};
    if (!result.ok) return refused('form', result);
    acted.current = true;
    toast.success(t(result.body.status === 'matched' ? 'sent-matched' : 'sent'));
    router.refresh();
    return {};
  }

  async function takeBack({ id, version }: GstReport) {
    const result = await post(GST_REPORT_WITHDRAW_PATH, { reportId: id, version });
    if (result === null) return;
    if (!result.ok) {
      refused('report', result);
      return;
    }
    acted.current = true;
    toast.success(t('taken-back'));
    router.refresh();
  }

  /** What the state means for the seller; with an open report there is no form below to point at. */
  const about = ({ state, settleBy }: GstAnswer): string => {
    if (state === 'differs' && settleBy !== null) {
      const date = formatInstant(settleBy, locale, zone);
      const when = Date.parse(settleBy) <= Date.now() ? 'late' : 'by';
      return t(`state-about.${open === null ? 'differs' : 'waiting'}-${when}`, { date });
    }
    return t(`state-about.${open === null ? state : 'waiting'}`);
  };

  // The status in force starts after the day the seller gave.
  const later =
    (report?.status === 'matched' || report?.status === 'recorded') &&
    report.effectiveFrom !== null &&
    answer?.registered === report.registered &&
    report.effectiveFrom < answer.from;
  const reportMails = open !== null || report?.status === 'turned-down' || later;
  const mail = supportEmail === '' ? null : <DocumentMail email={supportEmail} />;
  const banner =
    problem === null ? null : <Banner tone="critical">{t(`error.${problem.key}`)}</Banner>;
  // The form is not there while a report is open.
  const inForm = problem?.at === 'form' && open === null;

  return (
    <SettingsPage title={t('title')}>
      <SettingsSection title={t('current.title')}>
        <SettingRow label={t('current.status')} settingId="gst-status" plain>
          {answer === null ? (
            <p className="m-0 text-fg">
              {t(open === null ? 'current.none' : 'current.none-waiting')}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-fg">
                  {t(answer.registered ? 'since.registered' : 'since.not-registered', {
                    date: formatDay(answer.from, locale),
                  })}
                </span>
                <Badge tone={STATE_TONE[answer.state]}>{t(`state.${answer.state}`)}</Badge>
              </div>
              <p className="mt-2 mb-0 text-fg-secondary">{about(answer)}</p>
            </>
          )}
          {answer?.state === 'settled' || reportMails ? null : mail}
        </SettingRow>
      </SettingsSection>
      {report === null ? null : (
        <div ref={reportRef} tabIndex={-1} className="outline-none">
          <LastReport
            report={report}
            later={later}
            zone={zone}
            banner={inForm ? null : banner}
            mail={reportMails ? mail : null}
            supportEmail={supportEmail}
            pending={pending}
            onTakeBack={() => void takeBack(report)}
          />
        </div>
      )}
      {open === null ? (
        <SettingsSection title={t('form.title')} description={t('form.description')}>
          {/* A new report or a new status starts an empty form. */}
          <Form
            key={shown}
            answer={answer}
            today={today}
            pending={pending}
            problem={
              inForm || report === null ? (
                <>
                  {banner}
                  {problem?.key === 'too-many' && answer?.state === 'settled' && !reportMails
                    ? mail
                    : null}
                </>
              ) : null
            }
            onSend={send}
          />
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}

/** Where a refusal shows, and its message key under `gst-status.error`. */
interface Problem {
  readonly at: 'form' | 'report';
  readonly key: string;
}

const mailHref = (email: string, subject: string) =>
  `mailto:${email}?subject=${encodeURIComponent(subject)}`;

function DocumentMail({ email }: { readonly email: string }) {
  const t = useTranslations('gst-status');
  return (
    <p className="mt-2 mb-0">
      <a
        className="inline-flex min-h-11 max-w-full items-center font-medium wrap-anywhere text-link underline"
        href={mailHref(email, t('subject'))}
      >
        {t('email-document', { email })}
      </a>
    </p>
  );
}

function LastReport({
  report,
  later,
  zone,
  banner,
  mail,
  supportEmail,
  pending,
  onTakeBack,
}: {
  readonly report: GstReport;
  /** Accepted from a later day than the seller gave. */
  readonly later: boolean;
  readonly zone: string;
  readonly banner: ReactNode;
  readonly mail: ReactNode;
  readonly supportEmail: string;
  readonly pending: boolean;
  readonly onTakeBack: () => void;
}) {
  const t = useTranslations('gst-status');
  const locale = useLocale();
  const { ask, dialog } = useConfirm();
  const { status, refusal, effectiveFrom } = report;
  const said = t(report.registered ? 'registered' : 'not-registered');
  const what =
    effectiveFrom === null
      ? said
      : t('report.from', { status: said, date: formatDay(effectiveFrom, locale) });
  const line = (label: string, value: ReactNode) => (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="m-0 text-fg">{value}</dd>
    </div>
  );
  return (
    <SettingsSection title={t('report.title')}>
      <SettingRow label={t('report.answer')} plain>
        {banner === null ? null : <div className="mb-3">{banner}</div>}
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">{what}</span>
          <Badge tone={REPORT_TONE[status]}>{t(`report.status.${status}`)}</Badge>
        </div>
        <p className="mt-2 mb-0 text-fg-secondary">
          {t(
            refusal !== null
              ? `report.refusal.${refusal}`
              : later
                ? `report.about.${status}-later`
                : `report.about.${status}`,
          )}
        </p>
        <dl className="mt-2 mb-0 text-sm">
          {line(t('report.sent'), formatInstant(report.createdAt, locale, zone))}
          {status === 'open' && supportEmail !== ''
            ? line(t('report.address'), <span className="wrap-anywhere">{supportEmail}</span>)
            : null}
          {report.closedAt === null
            ? null
            : line(t('report.closed'), formatInstant(report.closedAt, locale, zone))}
        </dl>
        {status === 'open' ? null : mail}
        {status === 'open' ? (
          <div className="mt-3 flex flex-col items-start gap-2 sm:flex-row sm:flex-wrap">
            {supportEmail === '' ? null : (
              <LinkButton href={mailHref(supportEmail, t('subject'))}>{t('email')}</LinkButton>
            )}
            <Button
              variant="secondary"
              loading={pending}
              onClick={() =>
                ask({
                  title: t('take-back.title'),
                  body: t('take-back.body', { report: what }),
                  confirmLabel: t('take-back.confirm'),
                  cancelLabel: t('take-back.cancel'),
                  onConfirm: onTakeBack,
                })
              }
            >
              {t('take-back.action')}
            </Button>
          </div>
        ) : null}
      </SettingRow>
      {dialog}
    </SettingsSection>
  );
}

function Form({
  answer,
  today,
  pending,
  problem,
  onSend,
}: {
  readonly answer: GstAnswer | null;
  readonly today: string;
  readonly pending: boolean;
  /** Why the last report was not sent, beside the button. */
  readonly problem: ReactNode;
  readonly onSend: (form: ReportForm) => Promise<ReportErrors>;
}) {
  const t = useTranslations('gst-status');
  const [form, setForm] = useState<ReportForm>(EMPTY_REPORT);
  const [errors, setErrors] = useState<ReportErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  useFocusFirstInvalid(formRef, errors);
  const textOf = (key: string | undefined) => (key === undefined ? undefined : t(`field.${key}`));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found = reportErrorsOf(form, answer, today);
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setErrors(await onSend(form));
  }

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="flex flex-col items-start gap-4 p-5"
    >
      <RadioGroup
        name="registered"
        legend={t('form.question')}
        value={form.registered === null ? '' : form.registered ? 'yes' : 'no'}
        options={[
          { value: 'yes', label: t('form.yes') },
          { value: 'no', label: t('form.no') },
        ]}
        onChange={(value) => {
          setForm({ registered: value === 'yes', from: '' });
          setErrors({});
        }}
        boxed
        error={textOf(errors.registered)}
      />
      {asksDate(answer, form.registered) ? (
        <TextField
          name="effectiveFrom"
          type="date"
          label={t(form.registered === true ? 'form.started' : 'form.ended')}
          help={t('form.date-help')}
          min={EARLIEST_DAY}
          max={today}
          error={textOf(errors.from)}
          value={form.from}
          onChange={(event) => {
            const from = event.target.value;
            setForm((current) => ({ ...current, from }));
            setErrors({});
          }}
        />
      ) : null}
      {problem}
      <Button type="submit" loading={pending}>
        {t('form.send')}
      </Button>
    </form>
  );
}
