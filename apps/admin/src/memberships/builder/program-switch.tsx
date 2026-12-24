'use client';

import { Switch, TextAreaField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { useBuilderCalls } from './builder-calls.ts';
import { ConflictBanners } from './change-list.tsx';
import { REASON_MAX } from './publish-dialog.tsx';
import type { PlanConflict, Program, ProgramStatusAnswer } from './types.ts';

/**
 * Turns a program on or off, with a reason and a fresh two-step code. On is refused while its live
 * versions hold something that does not work yet; the reasons are listed. Off is immediate, and
 * members keep what they hold to its end.
 */
export function ProgramSwitch({
  program,
  csrfToken,
  onChanged,
}: {
  readonly program: Program;
  readonly csrfToken: string;
  readonly onChanged: (answer: ProgramStatusAnswer) => void;
}) {
  const t = useTranslations('memberships.builder');
  const s = useTranslations('memberships.builder.switch');
  const te = useTranslations('memberships.error');
  const labelId = useId();
  const calls = useBuilderCalls(csrfToken);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<readonly PlanConflict[]>([]);
  const on = program.status === 'on';
  const wrong = reason.trim() === '' || [...reason.trim()].length > REASON_MAX;

  function ask() {
    setReason('');
    setTried(false);
    setProblem(null);
    setConflicts([]);
    setAsking(true);
  }
  async function change() {
    setTried(true);
    if (wrong) return;
    setProblem(null);
    setConflicts([]);
    const outcome = await calls.setStatus(program.id, {
      status: on ? 'off' : 'on',
      version: program.version,
      reason: reason.trim(),
    });
    if (outcome.kind === 'refused') {
      setConflicts(outcome.conflicts);
      if (outcome.conflicts.length === 0) setProblem(outcome.problem);
    }
    if (outcome.kind !== 'ok') return;
    const { request } = outcome.body;
    const done = s(on ? 'turned-off' : 'turned-on', { name: program.name });
    toast.success(
      request === null ? done : `${done} ${t('publish.done-reviewed', { number: request.number })}`,
    );
    setAsking(false);
    onChanged(outcome.body);
  }

  return (
    <>
      <span className="flex min-h-(--mp-size-control-sm) items-center gap-2">
        <span id={labelId} className="text-sm font-medium text-fg">
          {s('label')}
        </span>
        <Switch checked={on} aria-labelledby={labelId} onCheckedChange={ask} />
      </span>
      {asking ? (
        <DocumentDialog
          form
          title={s(on ? 'off-title' : 'on-title', { name: program.name })}
          confirm={s(on ? 'off-confirm' : 'on-confirm')}
          labels={{ cancel: t('cancel'), reload: t('load-latest') }}
          destructive={on}
          pending={calls.pending}
          refusal={
            problem === null
              ? null
              : te((problem === 'stale' ? 'program-moved' : problem) as 'unknown')
          }
          stale={problem === 'stale'}
          onConfirm={() => void change()}
          onClose={() => setAsking(false)}
        >
          <ConflictBanners conflicts={conflicts} plans={program.plans} />
          <p className="m-0">{s(on ? 'off-body' : 'on-body', { audience: program.audience })}</p>
          <TextAreaField
            label={t('publish.reason')}
            rows={2}
            value={reason}
            error={tried && wrong ? te('field.reason', { max: REASON_MAX }) : undefined}
            onChange={(event) => setReason(event.target.value)}
          />
        </DocumentDialog>
      ) : null}
    </>
  );
}
