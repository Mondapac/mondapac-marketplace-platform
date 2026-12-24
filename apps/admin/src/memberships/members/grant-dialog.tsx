'use client';

import { Banner, DataList, Select, TextAreaField, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { useMembershipWrite, type WriteOutcome } from '../use-write.ts';
import {
  GRANT_MAX_DAYS,
  MOVE_API_PATH,
  MOVE_PREVIEW_API_PATH,
  REASON_MAX,
  addDays,
  dayIn,
  grantApiPath,
  grantChoices,
  isGrantDay,
  type GrantOutcome,
  type MovePreview,
  type ProgramOption,
} from './types.ts';
import { useMemberText } from './use-member-text.ts';

export type GrantTarget =
  | { readonly kind: 'one'; readonly memberId: string; readonly name: string }
  | {
      readonly kind: 'many';
      readonly memberIds: readonly string[];
      /** Sellers ticked with them: a seller's plan is changed on its own page. */
      readonly sellers: number;
    };

/** A change over the daily limit was filed: the way to its request. */
function toastFiled(text: string, label: string, requestId: string) {
  toast.info(text, {
    id: 'member-grant',
    action: { label, onClick: () => window.location.assign(`/system-requests/${requestId}`) },
  });
}

/**
 * Gives one buyer or up to 100 a plan until a day, with a reason and a fresh two-step code. A bulk
 * change first shows how many it touches and which way, and says when a second admin decides.
 */
export function GrantDialog({
  target,
  programs,
  preferredProgramId = null,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly target: GrantTarget;
  readonly programs: readonly ProgramOption[];
  readonly preferredProgramId?: string | null;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Something changed or was filed; `moveId` is what an undo of a bulk change takes. */
  readonly onDone: (outcome: GrantOutcome) => void;
}) {
  const t = useTranslations('memberships.members.grant');
  const tm = useTranslations('memberships');
  const text = useMemberText();
  const { write, pending } = useMembershipWrite(csrfToken);
  const choices = grantChoices(programs);
  const several = new Set(choices.map(({ program }) => program.id)).size > 1;
  const [planId, setPlanId] = useState(
    () =>
      (choices.find(({ program }) => program.id === preferredProgramId) ?? choices[0])?.planId ??
      '',
  );
  const [until, setUntil] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [preview, setPreview] = useState<MovePreview | null>(null);

  const choice = choices.find((each) => each.planId === planId);
  const zone = choice?.program.timeZone ?? 'UTC';
  const today = dayIn(Date.now(), zone);
  const untilWrong = !isGrantDay(until, zone, Date.now());
  const reasonWrong = reason.trim() === '' || [...reason.trim()].length > REASON_MAX;

  /** The body of an answer that went well; what was refused is shown in the dialog. */
  function bodyOf<T>(outcome: WriteOutcome<T>): T | null {
    if (outcome.kind === 'problem') setRefusal(text.problem(outcome));
    return outcome.kind === 'ok' ? outcome.body : null;
  }

  async function submit() {
    setTried(true);
    setRefusal(null);
    if (choice === undefined || untilWrong || reasonWrong) return;
    const grant = { planId, until, reason: reason.trim() };
    if (target.kind === 'many' && preview === null) {
      const { memberIds } = target;
      const asked = await write<MovePreview>(MOVE_PREVIEW_API_PATH, { planId, until, memberIds });
      setPreview(bodyOf(asked));
      return;
    }
    const done = bodyOf(
      target.kind === 'one'
        ? await write<GrantOutcome>(grantApiPath(target.memberId), grant)
        : await write<GrantOutcome>(MOVE_API_PATH, { ...grant, memberIds: target.memberIds }),
    );
    if (done === null) return;
    if (done.request !== null) {
      toastFiled(t('filed', { number: done.request.number }), t('open-request'), done.request.id);
    } else if (target.kind === 'one') {
      toast.success(t('done-one', { name: target.name, plan: choice.plan }), {
        id: 'member-grant',
      });
    }
    onDone(done);
    onClose();
  }

  const labels = { cancel: tm('cancel'), reload: tm('cancel') };
  const planLabel = (each: (typeof choices)[number]) =>
    several ? `${each.program.name}: ${each.plan}` : each.plan;

  if (preview !== null && target.kind === 'many') {
    const none = preview.members === 0;
    return (
      <DocumentDialog
        title={t('preview.title', { count: preview.members })}
        confirm={t(preview.needsReview ? 'preview.file' : 'preview.confirm', {
          count: preview.members,
        })}
        // With nobody to change the one way on is back to the form.
        labels={{ ...labels, cancel: t('preview.back') }}
        pending={pending}
        refusal={none ? t('preview.none') : refusal}
        stale={false}
        onConfirm={() => void (none ? setPreview(null) : submit())}
        onClose={() => {
          setRefusal(null);
          setPreview(null);
        }}
      >
        {preview.needsReview && !none ? (
          <Banner tone="attention">
            {t('preview.review', {
              limit: preview.limit.perDay,
              used: preview.limit.used,
            })}
          </Banner>
        ) : null}
        <DataList
          missing="-"
          rows={[
            {
              label: t('preview.plan'),
              value: t('preview.plan-until', {
                plan: preview.plan.name,
                day: text.lastDay(preview.endsAt, zone),
              }),
            },
            // Only what happens: a line of zero says nothing.
            ...(
              [
                ['up', preview.up],
                ['down', preview.down],
                ['new-end', preview.newEnd],
              ] as const
            ).flatMap(([key, count]) =>
              count === 0 ? [] : [{ label: t(`preview.${key}`), value: text.number(count) }],
            ),
            ...preview.from.map((entry) => ({
              label: t('preview.from', { plan: entry.plan?.name ?? t('preview.no-plan') }),
              value: text.number(entry.members),
            })),
            ...(preview.skipped.paused + preview.skipped.hasAsMuch === 0
              ? []
              : [
                  {
                    label: t('preview.skipped'),
                    value: t('preview.skipped-value', {
                      paused: preview.skipped.paused,
                      same: preview.skipped.hasAsMuch,
                    }),
                  },
                ]),
          ]}
        />
      </DocumentDialog>
    );
  }

  return (
    <DocumentDialog
      form
      title={
        target.kind === 'one'
          ? t('title-one', { name: target.name })
          : t('title-many', { count: target.memberIds.length })
      }
      confirm={t(target.kind === 'one' ? 'confirm' : 'continue')}
      labels={labels}
      pending={pending}
      refusal={choices.length === 0 ? t('no-plan') : refusal}
      stale={false}
      onConfirm={() => void submit()}
      onClose={onClose}
    >
      {target.kind === 'many' && target.sellers > 0 ? (
        <Banner tone="info">{t('sellers-left-out', { count: target.sellers })}</Banner>
      ) : null}
      <Select
        label={t('plan')}
        value={planId}
        disabled={choices.length === 0}
        options={choices.map((each) => ({ value: each.planId, label: planLabel(each) }))}
        onChange={(event) => setPlanId(event.target.value)}
      />
      <TextField
        type="date"
        label={t('until')}
        help={t('until-help', { max: GRANT_MAX_DAYS })}
        min={today}
        max={addDays(today, GRANT_MAX_DAYS)}
        value={until}
        error={tried && untilWrong ? t('until-error', { max: GRANT_MAX_DAYS }) : undefined}
        onChange={(event) => setUntil(event.target.value)}
      />
      <TextAreaField
        label={t('reason')}
        help={t('reason-help')}
        maxLength={REASON_MAX}
        value={reason}
        error={tried && reasonWrong ? t('reason-error', { max: REASON_MAX }) : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
    </DocumentDialog>
  );
}
