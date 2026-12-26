'use client';

import { Banner, Button, ConfirmAction, DataList, Dialog, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { instantToLocal, localToInstant } from '../content/slides/zone-time.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { languageName, numberFormat } from '../shared/intl.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { useMessageWords } from './use-message-words.ts';
import {
  blockerWords,
  emailPath,
  emailProblemOf,
  isPushTexts,
  isStale,
  sendProof,
  type CampaignEmail,
  type CampaignEmails,
  type EmailProblem,
} from './email-types.ts';

/** What an admin does with one email; each says first what happens. */
export type EmailStep = 'schedule' | 'approve' | 'view' | 'unschedule' | 'stop' | 'delete';

interface StepProps {
  readonly email: CampaignEmail;
  readonly name: string;
  readonly csrfToken: string;
  readonly onClose: (stale: boolean) => void;
  /** With the email as the API answered it; a deleted one has none. */
  readonly onDone: (email?: CampaignEmail) => void;
}

/** One command at a time, with the two-step code where the API asks for one. */
function useEmailCommand(csrfToken: string) {
  const guarded = useGuardedCall();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<EmailProblem | null>(null);
  const busy = useRef(false);
  async function run(
    email: CampaignEmail,
    method: 'POST' | 'DELETE',
    path: string,
    body?: object,
  ): Promise<{ readonly email: CampaignEmail | undefined } | null> {
    if (busy.current) return null;
    busy.current = true;
    setPending(true);
    setProblem(null);
    const result = await guarded<CampaignEmail | undefined>(
      method,
      path,
      body,
      csrfToken,
      sendProof(email),
    );
    busy.current = false;
    setPending(false);
    if (result.ok) return { email: result.body };
    if (isStepUpCancelled(result)) return null;
    if (result.failure.status === 401) window.location.assign('/session-ended');
    else setProblem(emailProblemOf(result.failure));
    return null;
  }
  return { pending, problem, setProblem, run };
}

/** Stop and Delete cannot be undone; Back to draft can, by scheduling again. */
export function EmailConfirmDialog({
  step,
  email,
  name,
  csrfToken,
  onClose,
  onDone,
}: StepProps & { readonly step: 'unschedule' | 'stop' | 'delete' }) {
  const t = useMessageWords(email.channel);
  const td = useTranslations('campaigns.dialog');
  const { pending, problem, run } = useEmailCommand(csrfToken);
  const stale = isStale(problem);
  async function confirm() {
    const { version: expectedVersion } = email;
    const path = emailPath(email.id);
    const done = await (step === 'delete'
      ? run(email, 'DELETE', `${path}?expectedVersion=${expectedVersion}`)
      : run(email, 'POST', `${path}/${step}`, step === 'stop' ? {} : { expectedVersion }));
    if (done !== null) onDone();
  }
  const close = () => {
    if (!pending) onClose(stale);
  };
  const error = problem === null ? null : t(`problem.${problem}`);
  if (step === 'unschedule') {
    return (
      <Dialog
        open
        title={t('unschedule.title', { name })}
        onClose={close}
        actions={
          stale ? (
            <Button onClick={close}>{td('reload')}</Button>
          ) : (
            <>
              <Button variant="secondary" disabled={pending} onClick={close}>
                {td('cancel')}
              </Button>
              <Button loading={pending} onClick={() => void confirm()}>
                {t('unschedule.action')}
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-3">
          <p>{t('unschedule.body')}</p>
          {error === null ? null : <Banner tone="critical">{error}</Banner>}
        </div>
      </Dialog>
    );
  }
  const started = step === 'stop' && email.startedAt !== null;
  // messages: campaigns.emails
  const body = started ? t('stop.started', { count: email.recipients.sent }) : t(`${step}.body`);
  return (
    <ConfirmAction
      open
      level={2}
      // messages: campaigns.emails
      title={t(`${step}.title`, { name })}
      body={<p>{body}</p>}
      rowName={name}
      // messages: campaigns.emails
      confirmLabel={t(`${step}.action`)}
      cancelLabel={td(stale ? 'close' : 'cancel')}
      pending={pending}
      confirmDisabled={stale}
      error={error}
      onConfirm={() => void confirm()}
      onCancel={close}
    />
  );
}

/** The time of a draft, on the clock of the Market. What is still missing is named instead. */
export function EmailScheduleDialog({
  email,
  name,
  around,
  zone,
  csrfToken,
  onClose,
  onDone,
}: StepProps & {
  readonly around: Pick<CampaignEmails, 'approvalAbove' | 'mode'>;
  readonly zone: string;
}) {
  const t = useMessageWords(email.channel);
  const td = useTranslations('campaigns.dialog');
  const locale = useLocale();
  const { pending, problem, setProblem, run } = useEmailCommand(csrfToken);
  const [local, setLocal] = useState(() =>
    email.sendAt === null ? '' : instantToLocal(email.sendAt, zone),
  );
  const [missing, setMissing] = useState(false);
  const stale = isStale(problem);
  const ready = email.blockers.length === 0;
  const time =
    problem === 'past' ||
    problem === 'after-campaign' ||
    problem === 'quiet-hours' ||
    problem === 'time';
  const close = () => {
    if (!pending) onClose(stale);
  };
  async function save() {
    const sendAt = localToInstant(local, zone);
    setMissing(sendAt === null);
    if (sendAt === null) return;
    const body = { expectedVersion: email.version, sendAt };
    const done = await run(email, 'POST', `${emailPath(email.id)}/schedule`, body);
    if (done !== null) onDone(done.email);
  }
  return (
    <Dialog
      open
      title={t('schedule.title', { name })}
      onClose={close}
      actions={
        stale || !ready ? (
          <Button onClick={close}>{td(stale ? 'reload' : 'close')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={pending} onClick={close}>
              {td('cancel')}
            </Button>
            <Button loading={pending} onClick={() => void save()}>
              {t('schedule.action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {ready ? (
          <>
            <p>
              {t(around.mode === 'test' ? 'schedule.test' : 'schedule.body', {
                count: email.audience ?? 0,
              })}
            </p>
            <TextField
              type="datetime-local"
              label={t('schedule.at')}
              help={t('schedule.zone', { zone: zone.replaceAll('_', ' ') })}
              error={missing ? t('problem.time') : time ? t(`problem.${problem}`) : undefined}
              value={local}
              onChange={({ target }) => {
                setLocal(target.value);
                setMissing(false);
                if (time) setProblem(null);
              }}
            />
            <p className="text-sm text-fg-muted">
              {around.approvalAbove === null
                ? t('schedule.code')
                : t('schedule.approval', {
                    above: numberFormat(locale).format(around.approvalAbove),
                  })}
            </p>
          </>
        ) : (
          <Banner tone="attention" title={t('blocked')}>
            <ul className="list-disc ps-5">
              {email.blockers.map((blocker) => (
                <li key={blocker}>{t(`blocker.${blockerWords(email, blocker)}`)}</li>
              ))}
            </ul>
          </Banner>
        )}
        {problem === null || time ? null : (
          <Banner tone="critical">{t(`problem.${problem}`)}</Banner>
        )}
      </div>
    </Dialog>
  );
}

/** The email as it is written, and for its second person the yes that sends it. */
export function EmailViewDialog({
  approve,
  email,
  name,
  audience,
  page,
  zone,
  languages,
  csrfToken,
  onClose,
  onDone,
}: StepProps & {
  /** The admin came to approve it. */
  readonly approve: boolean;
  /** Who gets it, and the page its button opens, in words. */
  readonly audience: string;
  readonly page: string;
  readonly zone: string;
  readonly languages: readonly string[];
}) {
  const t = useMessageWords(email.channel);
  const words = useTranslations('campaigns.emails');
  const td = useTranslations('campaigns.dialog');
  const locale = useLocale();
  const { pending, problem, run } = useEmailCommand(csrfToken);
  const stale = isStale(problem);
  const close = () => {
    if (!pending) onClose(stale);
  };
  async function save() {
    const body = { expectedVersion: email.version };
    if ((await run(email, 'POST', `${emailPath(email.id)}/approve`, body)) !== null) onDone();
  }
  const [opened] = useState(() => Date.now());
  /** The yes starts it: its time has passed, or a part of it was sent already. */
  const due =
    email.startedAt !== null || (email.sendAt !== null && Date.parse(email.sendAt) <= opened);
  const written = [
    ...languages.filter((one) => email.texts[one] !== undefined),
    ...Object.keys(email.texts).filter((one) => !languages.includes(one)),
  ];
  return (
    <Dialog
      open
      size="form"
      title={t(approve ? 'approve.title' : 'view.title', { name })}
      onClose={close}
      actions={
        !approve || stale || email.blockers.length > 0 ? (
          <Button onClick={close}>{td(stale ? 'reload' : 'close')}</Button>
        ) : (
          <>
            <Button variant="secondary" disabled={pending} onClick={close}>
              {td('cancel')}
            </Button>
            <Button loading={pending} onClick={() => void save()}>
              {t('approve.action')}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-4">
        {approve ? <p>{t(due ? 'approve.body-now' : 'approve.body')}</p> : null}
        {approve && email.halt !== null ? (
          <Banner tone="attention">{t(`halt.${email.halt}`)}</Banner>
        ) : null}
        {approve && email.blockers.length > 0 ? (
          <Banner tone="attention" title={t('blocked')}>
            <ul className="list-disc ps-5">
              {email.blockers.map((blocker) => (
                <li key={blocker}>{t(`blocker.${blockerWords(email, blocker)}`)}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        <DataList
          missing={t('none')}
          rows={[
            { label: t('col.goes-to'), value: audience },
            {
              label: t('view.count'),
              value: email.audience === null ? null : numberFormat(locale).format(email.audience),
            },
            {
              label: t('col.when'),
              value: email.sendAt === null ? null : formatInstantInZone(email.sendAt, locale, zone),
            },
            { label: t('link.label'), value: page },
            ...(email.startedAt === null
              ? []
              : [
                  {
                    label: t('view.sent'),
                    value: numberFormat(locale).format(email.recipients.sent),
                  },
                ]),
          ]}
        />
        {written.map((language) => {
          const texts = email.texts[language]!;
          return (
            <section
              key={language}
              aria-label={languageName(language, locale)}
              className="flex flex-col gap-2 rounded-lg border border-line p-4"
            >
              {written.length > 1 ? (
                <p className="text-sm text-fg-muted">{languageName(language, locale)}</p>
              ) : null}
              {isPushTexts(texts) ? (
                <>
                  <p dir="auto" lang={language} className="font-semibold wrap-anywhere">
                    {texts.title}
                  </p>
                  <p dir="auto" lang={language} className="wrap-anywhere">
                    {texts.body}
                  </p>
                </>
              ) : (
                <>
                  <p dir="auto" className="text-sm wrap-anywhere text-fg-muted">
                    {words.rich('view.subject', {
                      subject: () => <bdi lang={language}>{texts.subject}</bdi>,
                    })}
                  </p>
                  <p dir="auto" lang={language} className="text-lg font-semibold wrap-anywhere">
                    {texts.heading}
                  </p>
                  {texts.paragraphs.map((paragraph, index) => (
                    <p key={index} dir="auto" lang={language} className="wrap-anywhere">
                      {paragraph}
                    </p>
                  ))}
                  <p dir="auto" className="font-semibold wrap-anywhere">
                    {words.rich('view.button', {
                      text: () => <bdi lang={language}>{texts.button}</bdi>,
                    })}
                  </p>
                </>
              )}
            </section>
          );
        })}
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
      </div>
    </Dialog>
  );
}
