'use client';

import {
  Banner,
  SaveBar,
  SettingRow,
  SettingSwitch,
  SettingsPage,
  SettingsSection,
  toast,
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
  SELLER_SIGN_UP_CODE,
  SELLER_SIGN_UP_PATH,
  sellerSignUpAnswerOf,
  type SellerSignUpAnswer,
} from './types.ts';

interface Draft {
  readonly open: boolean;
}

const toDraft = (answer: SellerSignUpAnswer): Draft => ({ open: answer.open });
const versionOf = (answer: SellerSignUpAnswer) => answer.version;

async function reload(): Promise<SellerSignUpAnswer | null> {
  const fresh = await callApi<unknown>('GET', SELLER_SIGN_UP_PATH);
  return fresh.ok ? sellerSignUpAnswerOf(fresh.body) : null;
}

/**
 * Settings › Sellers › Seller sign-up: whether people can create a seller account themselves in the
 * Market (seller sign-up journey PR 0.4). Every change asks for a fresh two-step code. The answer
 * drives the screen, nothing is optimistic; a stale version keeps the draft and compares it with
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
    reload,
    changes: (saved, draft): readonly FieldChange[] =>
      draft.open === saved.open
        ? []
        : [
            {
              key: SELLER_SIGN_UP_CODE,
              label: t(`${P}.label`),
              saved: label(saved.open),
              yours: label(draft.open),
            },
          ],
  });
  const dirty = canManage && form.dirty;
  const count = canManage ? form.count : 0;

  // The note is asked only where the view says a change is reviewed.
  const reviewed = form.saved.reviewed;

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
    const result = await form.run(
      async (expectedVersion): Promise<SaveResult<SellerSignUpAnswer>> => {
        const answer = await guarded<{ settings?: readonly { request?: unknown }[] }>(
          'PUT',
          SELLER_SIGN_UP_PATH,
          {
            changes: [
              {
                code: SELLER_SIGN_UP_CODE,
                value: form.draft.open ? 'on' : 'off',
                expectedVersion,
              },
            ],
            ...(sent === null ? {} : { note: sent }),
          },
          csrfToken,
        );
        if (answer.ok) {
          const saved = sellerSignUpAnswerOf(answer.body);
          sentForReview({ request: answer.body.settings?.[0]?.request });
          return { status: 'saved', saved: saved ?? { ...form.saved, open: form.draft.open } };
        }
        if (isStepUpCancelled(answer)) return { status: 'failed' };
        if (answer.failure.status === 401) window.location.assign('/session-ended');
        else if (isNoteFailure(answer.failure)) setNoteError('rejected');
        else if (listsProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
        else setProblem(listsProblemOf(answer.failure));
        return { status: 'failed' };
      },
    );
    if (result.status === 'saved') {
      setNote('');
      toast.success(t(`${P}.saved`));
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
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
        text:
          form.saved.version === 0
            ? t(`${P}.version-defaults`)
            : t(`${P}.version`, { version: form.saved.version }),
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
            errorCount={0}
            errorsSummary={t('settings.bar.errors', { count: 0 })}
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
            onCheckedChange={(open) => form.setDraft({ open })}
          />
        </SettingRow>
      </SettingsSection>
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
