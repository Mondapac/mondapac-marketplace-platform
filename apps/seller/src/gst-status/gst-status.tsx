'use client';

import {
  Badge,
  Banner,
  Button,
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
import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';
import { useFocusFirstInvalid } from '../auth/use-focus-first-invalid.ts';
import { formatDay, formatInstant } from '../catalog/format.ts';
import {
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
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const { answer, report, zone } = view;
  const open = report?.status === 'open' ? report : null;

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

  /** The field errors of a refusal; the rest shows above the page. */
  function refused(result: Extract<ApiResult<unknown>, { ok: false }>): ReportErrors {
    const { field, key, reload } = reportProblemOf(result.failure);
    if (key !== undefined) setProblem(key);
    if (reload) router.refresh();
    return field ?? {};
  }

  async function send(form: ReportForm): Promise<ReportErrors> {
    const result = await post<GstReport>(GST_REPORT_PATH, {
      registered: form.registered,
      ...(asksDate(answer, form.registered) ? { effectiveFrom: form.from } : {}),
    });
    if (result === null) return {};
    if (!result.ok) return refused(result);
    toast.success(t(result.body.status === 'matched' ? 'sent-matched' : 'sent'));
    router.refresh();
    return {};
  }

  async function takeBack({ id, version }: GstReport) {
    const result = await post(GST_REPORT_WITHDRAW_PATH, { reportId: id, version });
    if (result === null) return;
    if (!result.ok) {
      refused(result);
      return;
    }
    toast.success(t('taken-back'));
    router.refresh();
  }

  /** What the state means for the seller; with an open report there is no form below to point at. */
  const about = ({ state, settleBy }: GstAnswer): string => {
    if (state === 'differs' && settleBy !== null) {
      const date = formatInstant(settleBy, locale, zone);
      return t(open === null ? 'state-about.differs-by' : 'state-about.waiting-by', { date });
    }
    return t(`state-about.${open === null ? state : 'waiting'}`);
  };

  return (
    <SettingsPage
      title={t('title')}
      banner={
        problem === null ? undefined : <Banner tone="critical">{t(`error.${problem}`)}</Banner>
      }
    >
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
        </SettingRow>
      </SettingsSection>
      {report === null ? null : (
        <LastReport
          report={report}
          zone={zone}
          supportEmail={supportEmail}
          pending={pending}
          onTakeBack={() => void takeBack(report)}
        />
      )}
      {open === null ? (
        <SettingsSection title={t('form.title')} description={t('form.description')}>
          {/* A new report or a new status starts an empty form. */}
          <Form
            key={`${report?.id}:${report?.status}`}
            answer={answer}
            today={today}
            pending={pending}
            onSend={send}
          />
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}

function LastReport({
  report,
  zone,
  supportEmail,
  pending,
  onTakeBack,
}: {
  readonly report: GstReport;
  readonly zone: string;
  readonly supportEmail: string;
  readonly pending: boolean;
  readonly onTakeBack: () => void;
}) {
  const t = useTranslations('gst-status');
  const locale = useLocale();
  const { ask, dialog } = useConfirm();
  const { status, refusal, effectiveFrom } = report;
  // The seller can still send the document that a check is waiting for.
  const wantsDocument = status === 'open' || status === 'turned-down';
  const said = t(report.registered ? 'registered' : 'not-registered');
  const line = (label: string, value: ReactNode) => (
    <div className="flex flex-wrap gap-x-2">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="m-0 text-fg">{value}</dd>
    </div>
  );
  return (
    <SettingsSection title={t('report.title')}>
      <SettingRow label={t('report.answer')} plain>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-fg">
            {effectiveFrom === null
              ? said
              : t('report.from', { status: said, date: formatDay(effectiveFrom, locale) })}
          </span>
          <Badge tone={REPORT_TONE[status]}>{t(`report.status.${status}`)}</Badge>
        </div>
        <p className="mt-2 mb-0 text-fg-secondary">
          {t(refusal === null ? `report.about.${status}` : `report.refusal.${refusal}`)}
        </p>
        <dl className="mt-2 mb-0 text-sm">
          {line(t('report.sent'), formatInstant(report.createdAt, locale, zone))}
          {report.closedAt === null
            ? null
            : line(t('report.closed'), formatInstant(report.closedAt, locale, zone))}
        </dl>
        {!wantsDocument || supportEmail === '' ? null : (
          <p className="mt-2 mb-0">
            <a
              className="inline-flex min-h-11 max-w-full items-center font-medium wrap-anywhere text-link underline"
              href={`mailto:${supportEmail}?subject=${encodeURIComponent(t('subject'))}`}
            >
              {t('email-document', { email: supportEmail })}
            </a>
          </p>
        )}
        {status === 'open' ? (
          <div className="mt-3">
            <Button
              variant="secondary"
              loading={pending}
              onClick={() =>
                ask({
                  title: t('take-back.title'),
                  body: t('take-back.body'),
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
  onSend,
}: {
  readonly answer: GstAnswer | null;
  readonly today: string;
  readonly pending: boolean;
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
      <Button type="submit" loading={pending}>
        {t('form.send')}
      </Button>
    </form>
  );
}
