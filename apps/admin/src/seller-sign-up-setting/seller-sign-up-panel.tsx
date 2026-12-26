'use client';

import {
  Banner,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingSwitch,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import {
  isNoteFailure,
  ReviewNoteField,
  trimmedNote,
  useSentForReview,
} from '../shared/review-note.tsx';
import { listsProblemOf } from '../lists-settings/errors.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import {
  ANSWER_DAYS_BOUNDS,
  ANSWER_DAYS_CODE,
  answerDaysOf,
  SELLER_SIGN_UP_CODE,
  SELLER_SIGN_UP_PATH,
  sellerSignUpAnswerOf,
  type SellerSignUpAnswer,
} from './types.ts';

interface Draft {
  readonly open: boolean;
  /** As typed. */
  readonly days: string;
}

const DAYS_ID = 'setting-answer-days';
const toDraft = (answer: SellerSignUpAnswer): Draft => ({
  open: answer.open,
  days: answer.answerDays?.value ?? '',
});
/** Moves with either setting; each is saved from its own version. */
const versionOf = (answer: SellerSignUpAnswer) =>
  answer.version + (answer.answerDays?.version ?? 0);
const daysMoved = (saved: SellerSignUpAnswer, draft: Draft) =>
  saved.answerDays !== null &&
  (answerDaysOf(draft.days) ?? draft.days.trim()) !== saved.answerDays.value;

async function read(): Promise<SellerSignUpAnswer | null> {
  const fresh = await callApi<unknown>('GET', SELLER_SIGN_UP_PATH);
  return fresh.ok ? sellerSignUpAnswerOf(fresh.body) : null;
}

/**
 * The draft after someone else saved first: a field this admin did not change follows what is saved
 * now. So the next save never puts back a switch they did not touch.
 */
const rebased = (before: SellerSignUpAnswer, draft: Draft, now: SellerSignUpAnswer): Draft => ({
  open: draft.open === before.open ? now.open : draft.open,
  days: daysMoved(before, draft) ? draft.days : toDraft(now).days,
});

/**
 * Settings › Sellers › Seller sign-up: whether people can create a seller account themselves in the
 * Market, and within how many business days their application is answered (seller sign-up journey PRs
 * 0.4 and 2.4a). Every change asks for a fresh two-step code. The answer drives the
 * screen, nothing is optimistic; a stale version keeps what this admin changed and compares it with
 * what is saved now (the hub's conflict view).
 */
export function SellerSignUpPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: SellerSignUpAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const P = 'seller-sign-up-setting';
  const guarded = useGuardedCall();
  const [problem, setProblem] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<'required' | 'rejected' | null>(null);
  const sentForReview = useSentForReview();
  const label = (open: boolean) => t(`${P}.${open ? 'open' : 'closed'}`);
  const form = useSettingsForm<SellerSignUpAnswer, Draft>({
    initial,
    toDraft,
    versionOf,
    reload: async () => {
      const now = await read();
      if (now !== null) form.setDraft((draft) => rebased(latest, draft, now));
      return now;
    },
    changes: (saved, draft): readonly FieldChange[] => [
      ...(draft.open === saved.open
        ? []
        : [
            {
              key: SELLER_SIGN_UP_CODE,
              label: t(`${P}.label`),
              saved: label(saved.open),
              yours: label(draft.open),
            },
          ]),
      ...(daysMoved(saved, draft)
        ? [
            {
              key: ANSWER_DAYS_CODE,
              label: t(`${P}.answer-days.label`),
              saved: saved.answerDays!.value,
              yours: draft.days.trim(),
            },
          ]
        : []),
    ],
  });
  const latest = form.theirs ?? form.saved;
  const live = useLiveErrors<typeof ANSWER_DAYS_CODE>(
    daysMoved(latest, form.draft) && answerDaysOf(form.draft.days) === null
      ? [ANSWER_DAYS_CODE]
      : [],
  );
  const daysError = live.has(ANSWER_DAYS_CODE)
    ? t(`${P}.answer-days.invalid`, ANSWER_DAYS_BOUNDS)
    : undefined;
  const dirty = canManage && form.dirty;
  const count = canManage ? form.count : 0;

  // The note is asked only where the view says a change is reviewed.
  const reviewed = form.saved.reviewed;

  function discard() {
    form.discard();
    live.reset();
    setProblem(null);
    setNote('');
    setNoteError(null);
  }

  async function save() {
    setProblem(null);
    const days = answerDaysOf(form.draft.days);
    const sendsDays = daysMoved(latest, form.draft);
    if (sendsDays && days === null) {
      live.attempt();
      return;
    }
    const sent = reviewed ? trimmedNote(note) : null;
    if (reviewed && sent === null) {
      setNoteError('required');
      return;
    }
    setNoteError(null);
    const result = await form.run(async (): Promise<SaveResult<SellerSignUpAnswer>> => {
      const answer = await guarded<{ settings?: readonly { request?: unknown }[] }>(
        'PUT',
        SELLER_SIGN_UP_PATH,
        {
          changes: [
            ...(form.draft.open === latest.open
              ? []
              : [
                  {
                    code: SELLER_SIGN_UP_CODE,
                    value: form.draft.open ? 'on' : 'off',
                    expectedVersion: latest.version,
                  },
                ]),
            ...(sendsDays
              ? [
                  {
                    code: ANSWER_DAYS_CODE,
                    value: days,
                    expectedVersion: latest.answerDays!.version,
                  },
                ]
              : []),
          ],
          ...(sent === null ? {} : { note: sent }),
        },
        csrfToken,
      );
      if (answer.ok) {
        for (const row of answer.body.settings ?? []) sentForReview({ request: row.request });
        // The answer names only what was sent; someone may have changed the other setting meanwhile.
        const partly = latest.answerDays !== null && answer.body.settings?.length !== 2;
        return {
          status: 'saved',
          saved:
            (partly ? await read() : null) ?? sellerSignUpAnswerOf(answer.body, latest) ?? latest,
        };
      }
      if (isStepUpCancelled(answer)) return { status: 'failed' };
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (isNoteFailure(answer.failure)) setNoteError('rejected');
      else if (listsProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(listsProblemOf(answer.failure));
      return { status: 'failed' };
    });
    if (result.status === 'saved') {
      setNote('');
      live.reset();
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    daysError === undefined ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: 1 })}
        items={[{ id: DAYS_ID, label: t(`${P}.answer-days.label`), reason: daysError }]}
        focusSignal={live.attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);
  const banner =
    banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>;

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={{
        text: versionOf(form.saved) === 0 ? t(`${P}.version-defaults`) : t(`${P}.changed-before`),
      }}
      banner={banner}
      onSubmit={canManage ? () => void save() : undefined}
      dirty={dirty}
      leave={{
        title: t('settings.leave.title'),
        message: t('settings.leave.message'),
        stay: t('settings.leave.stay'),
        leave: t('settings.leave.leave'),
      }}
      saveBar={
        canManage ? (
          <SaveBar
            count={count}
            summary={t('settings.bar.summary', { count })}
            errorCount={live.shown.length}
            errorsSummary={t('settings.bar.errors', { count: live.shown.length })}
            saving={form.saving}
            labels={{
              region: t('settings.bar.region'),
              discard: t('settings.bar.discard'),
              save: t('settings.bar.save'),
              saving: t('settings.bar.saving'),
            }}
            onDiscard={discard}
          />
        ) : null
      }
    >
      <SettingsSection title={t(`${P}.section`)} description={t(`${P}.intro`)}>
        <SettingRow
          settingId={SELLER_SIGN_UP_CODE}
          label={t(`${P}.label`)}
          help={t(`${P}.help`)}
          changed={form.draft.open !== form.saved.open}
          disabled={!canManage}
        >
          <SettingSwitch
            name="sellerSignUp"
            onText={label(true)}
            offText={label(false)}
            checked={form.draft.open}
            onCheckedChange={(open) => form.setDraft((draft) => ({ ...draft, open }))}
          />
        </SettingRow>
      </SettingsSection>
      {latest.answerDays === null ? null : (
        <SettingsSection
          title={t(`${P}.answer-days.section`)}
          description={t(`${P}.answer-days.intro`)}
        >
          <SettingRow
            id={DAYS_ID}
            settingId={ANSWER_DAYS_CODE}
            label={t(`${P}.answer-days.label`)}
            help={t(`${P}.answer-days.help`, ANSWER_DAYS_BOUNDS)}
            error={daysError}
            changed={daysMoved(form.saved, form.draft)}
            disabled={!canManage}
          >
            <SettingInput
              name="answerDays"
              dir="ltr"
              autoComplete="off"
              inputMode="numeric"
              maxLength={2}
              className="md:max-w-32"
              value={form.draft.days}
              onChange={(event) => {
                const days = event.target.value;
                form.setDraft((draft) => ({ ...draft, days }));
              }}
              onBlur={() => live.touch(ANSWER_DAYS_CODE)}
            />
          </SettingRow>
        </SettingsSection>
      )}
      {reviewed && canManage ? (
        <SettingsSection title={t(`${P}.review-section`)}>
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
