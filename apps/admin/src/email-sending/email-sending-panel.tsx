'use client';

import {
  Banner,
  Button,
  SaveBar,
  SettingRow,
  SettingSwitch,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { callApi } from '../api/client.ts';
import { connectionHref } from '../connections/types.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { BlockedAddress } from './blocked-address.tsx';
import { emailSendingProblemOf } from './errors.ts';
import {
  EMAIL_SENDING_CODE,
  EMAIL_SENDING_PATH,
  EMAIL_TEST_PATH,
  emailSendingOf,
  savedEmailSendingOf,
  type EmailSendingAnswer,
  type EmailSendingGap,
  type EmailTestOutcome,
} from './types.ts';

const LINK = 'font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus';

async function read(): Promise<EmailSendingAnswer | null> {
  const fresh = await callApi<unknown>('GET', EMAIL_SENDING_PATH);
  return fresh.ok ? emailSendingOf(fresh.body) : null;
}

/**
 * Settings › Integrations › Email sending: the switch that sends the Market's email through Amazon SES
 * (each change with a fresh two-step code), a test to the admin's own address, and the blocked
 * addresses. The switch cannot go on while something is missing; going off always works.
 */
export function EmailSendingPanel({
  initial,
  canManage,
  canRelease,
  csrfToken,
}: {
  readonly initial: EmailSendingAnswer;
  readonly canManage: boolean;
  /** May look up a blocked address and release it. */
  readonly canRelease: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('email-sending');
  const chrome = useSettingsChrome();
  const guarded = useGuardedCall();
  const sentForReview = useSentForReview();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const stateOf = (on: boolean) => t(on ? 'on' : 'off');
  const form = useSettingsForm<EmailSendingAnswer, boolean>({
    initial,
    toDraft: ({ on }) => on,
    versionOf: ({ version }) => version,
    reload: read,
    changes: (saved, draft): readonly FieldChange[] =>
      draft === saved.on
        ? []
        : [
            {
              key: EMAIL_SENDING_CODE,
              label: t('label'),
              saved: stateOf(saved.on),
              yours: stateOf(draft),
            },
          ],
  });
  const latest = form.theirs ?? form.saved;
  const { missing } = latest;
  const { reviewed } = form.saved;

  function discard() {
    form.discard();
    setProblem(null);
    setNote('');
    setNoteError(null);
  }

  async function save() {
    setProblem(null);
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const result = await form.run(async (): Promise<SaveResult<EmailSendingAnswer>> => {
      const answer = await guarded<{ settings?: readonly { request?: unknown }[] }>(
        'PUT',
        EMAIL_SENDING_PATH,
        {
          changes: [
            {
              code: EMAIL_SENDING_CODE,
              value: form.draft ? 'on' : 'off',
              expectedVersion: latest.version,
            },
          ],
          ...(sent === null ? {} : { note: sent }),
        },
        csrfToken,
      );
      if (answer.ok) {
        for (const row of answer.body.settings ?? []) sentForReview({ request: row.request });
        return { status: 'saved', saved: savedEmailSendingOf(answer.body, latest) ?? latest };
      }
      if (isStepUpCancelled(answer)) return { status: 'failed' };
      const code = emailSendingProblemOf(answer.failure);
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (code === 'conflict') return { status: 'conflict' };
      else setProblem(code);
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      toast.success(t('saved'));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const connection = (
    <a className={LINK} href={connectionHref('amazon-ses')}>
      {t('open-connection')}
    </a>
  );
  const banners = [
    canManage ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('view-only.title')}>
        {t('view-only.body')}
      </SettingsViewOnlyBanner>
    ),
    form.saved.on && missing !== null ? (
      <Banner
        key="stopped"
        tone="critical"
        title={t(missing === 'key-not-working' ? 'stopped.title-unsure' : 'stopped.title')}
      >
        <p>{t(`stopped.${missing}`)}</p>
        {missing === 'server' ? null : (
          <a
            className={`${LINK} inline-flex min-h-11 items-center lg:min-h-0`}
            href={connectionHref('amazon-ses')}
          >
            {t('open-connection')}
          </a>
        )}
      </Banner>
    ) : null,
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);
  // Off always works; on only when nothing is missing.
  const locked = missing !== null && !latest.on && !form.draft;

  return (
    <SettingsPage
      title={t('title')}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canManage ? () => void save() : undefined}
      dirty={canManage && form.dirty}
      leave={chrome.leave}
      saveBar={
        canManage ? (
          <SaveBar
            {...chrome.saveBar({ count: form.count, saving: form.saving, onDiscard: discard })}
          />
        ) : null
      }
    >
      <SettingsSection title={t('section')} description={t('intro')}>
        <SettingRow
          settingId={EMAIL_SENDING_CODE}
          label={t('label')}
          help={
            locked ? (
              <>
                {t(`missing.${missing}`)} {missing === 'server' ? null : connection}
              </>
            ) : (
              t('help')
            )
          }
          changed={form.draft !== form.saved.on}
          disabled={!canManage || locked}
        >
          <SettingSwitch
            name="emailSending"
            onText={stateOf(true)}
            offText={stateOf(false)}
            checked={form.draft}
            onCheckedChange={(on) => form.setDraft(() => on)}
          />
        </SettingRow>
      </SettingsSection>
      {canManage ? (
        <TestEmail missing={missing} canRelease={canRelease} csrfToken={csrfToken} />
      ) : null}
      {canRelease ? <BlockedAddress csrfToken={csrfToken} /> : null}
      {reviewed && canManage ? (
        <SettingsSection title={t('review-section')}>
          <div className="px-5 py-4">
            <ReviewNoteField
              value={note}
              onChange={(next) => {
                setNote(next);
                setNoteError(null);
              }}
              error={noteError ?? undefined}
            />
          </div>
        </SettingsSection>
      ) : null}
    </SettingsPage>
  );
}

/** One mail through Amazon SES to the admin's own address, also while the switch is off. */
function TestEmail({
  missing,
  canRelease,
  csrfToken,
}: {
  readonly missing: EmailSendingGap | null;
  /** Sees the section where a blocked address is looked up. */
  readonly canRelease: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('email-sending');
  const reasonId = useId();
  const reason =
    missing === 'server' ? t('test.no-server') : missing === 'key' ? t('missing.key') : null;
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ readonly good: boolean; readonly text: string } | null>(
    null,
  );
  async function send() {
    setPending(true);
    setResult(null);
    const answer = await callApi<{ readonly outcome: EmailTestOutcome }>(
      'POST',
      EMAIL_TEST_PATH,
      {},
      csrfToken,
    );
    setPending(false);
    if (answer.ok) {
      const { outcome } = answer.body;
      setResult({
        good: outcome === 'sent',
        text: t(`test.outcome.${outcome === 'blocked' && !canRelease ? 'blocked-ask' : outcome}`),
      });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    setResult({ good: false, text: t(`error.${emailSendingProblemOf(answer.failure)}`) });
  }
  return (
    <SettingsSection title={t('test.title')} description={t('test.about')}>
      <div className="flex flex-col items-start gap-3 px-5 py-4">
        <div role="status" className="w-full empty:hidden">
          {result === null ? null : (
            <Banner tone={result.good ? 'success' : 'attention'}>{result.text}</Banner>
          )}
        </div>
        <Button
          variant="secondary"
          loading={pending}
          loadingLabel={t('test.sending')}
          softDisabled={reason !== null}
          aria-describedby={reason === null ? undefined : reasonId}
          onClick={() => void send()}
        >
          {t('test.send')}
        </Button>
        {reason === null ? null : (
          <p id={reasonId} className="m-0 text-sm text-fg-muted">
            {reason}
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
