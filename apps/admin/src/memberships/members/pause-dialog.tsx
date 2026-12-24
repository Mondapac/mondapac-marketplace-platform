'use client';

import { TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { useMembershipWrite } from '../use-write.ts';
import { REASON_MAX, pauseApiPath, type MemberRow } from './types.ts';
import { useMemberText } from './use-member-text.ts';

/**
 * Pauses the club for one buyer, with a reason, or starts it again. A pause takes benefits away and
 * asks no code; starting it again gives them back and asks one.
 */
export function PauseDialog({
  row,
  csrfToken,
  onClose,
  onDone,
}: {
  readonly row: MemberRow;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}) {
  const t = useTranslations('memberships.members.pause');
  const tm = useTranslations('memberships');
  const text = useMemberText();
  const { write, pending } = useMembershipWrite(csrfToken);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const pausing = row.pause === null;
  const reasonWrong = pausing && reason.trim() === '';
  const name = text.nameOf(row);

  async function submit() {
    setTried(true);
    setRefusal(null);
    if (reasonWrong) return;
    const outcome = await write(pauseApiPath(row.memberId), {
      programId: row.program.id,
      paused: pausing,
      ...(pausing ? { reason: reason.trim() } : {}),
    });
    if (outcome.kind === 'problem') setRefusal(text.problem(outcome));
    if (outcome.kind !== 'ok') return;
    toast.success(t(pausing ? 'paused' : 'resumed', { name }), { id: 'member-pause' });
    onDone();
    onClose();
  }

  return (
    <DocumentDialog
      form={pausing}
      destructive={pausing}
      title={t(pausing ? 'title' : 'resume-title', { name })}
      confirm={t(pausing ? 'confirm' : 'resume-confirm')}
      labels={{ cancel: tm('cancel'), reload: tm('cancel') }}
      pending={pending}
      refusal={refusal}
      stale={false}
      onConfirm={() => void submit()}
      onClose={onClose}
    >
      <p>{t(pausing ? 'body' : 'resume-body', { program: row.program.name })}</p>
      {pausing ? (
        <TextAreaField
          label={t('reason')}
          help={t('reason-help')}
          maxLength={REASON_MAX}
          value={reason}
          error={tried && reasonWrong ? t('reason-error') : undefined}
          onChange={(event) => setReason(event.target.value)}
        />
      ) : null}
    </DocumentDialog>
  );
}
