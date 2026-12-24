'use client';

import { Banner, Button, toast } from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { DocumentDialog } from '../../content/document-dialog.tsx';
import { instantInZone } from '../../shared/format.ts';
import { useBuilderCalls } from './builder-calls.ts';
import type { PlanSchedule } from './types.ts';

/** The plan's open schedule: when its version starts and, if set, when the one before comes back. */
export function PlanScheduleBanner({
  planId,
  schedule,
  zone,
  canCancel,
  csrfToken,
}: {
  readonly planId: string;
  readonly schedule: PlanSchedule;
  /** The program's zone. */
  readonly zone: string;
  readonly canCancel: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('memberships.builder');
  const s = useTranslations('memberships.builder.schedule');
  const te = useTranslations('memberships.error');
  const locale = useLocale();
  const router = useRouter();
  const calls = useBuilderCalls(csrfToken);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const waiting = schedule.state === 'scheduled';
  const start = instantInZone(schedule.startsAt, locale, zone);
  const back = instantInZone(schedule.endsAt, locale, zone);
  const base = schedule.baseNumber ?? 0;

  async function cancel() {
    setProblem(null);
    const outcome = await calls.cancelSchedule(planId, schedule.id);
    if (outcome.kind === 'refused') setProblem(outcome.problem);
    if (outcome.kind !== 'ok') return;
    toast.success(s('cancelled'));
    setAsking(false);
    router.refresh();
  }

  return (
    <>
      <Banner tone="info">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span>
            {!waiting
              ? s('live', { number: schedule.publishedNumber ?? 0, back, base })
              : schedule.endsAt === null
                ? s('waiting', { start })
                : s('waiting-return', { start, back, base })}
          </span>
          {waiting && canCancel ? (
            <Button
              variant="secondary"
              size="sm"
              className="shrink-0 self-start sm:self-auto"
              onClick={() => {
                setProblem(null);
                setAsking(true);
              }}
            >
              {s('cancel')}
            </Button>
          ) : null}
        </div>
      </Banner>
      {asking ? (
        <DocumentDialog
          title={s('cancel-title')}
          confirm={s('cancel')}
          labels={{ cancel: s('keep'), reload: t('load-latest') }}
          destructive
          pending={calls.pending}
          refusal={
            problem === null
              ? null
              : te((problem === 'stale' ? 'schedule-moved' : problem) as 'unknown')
          }
          stale={problem === 'stale'}
          onConfirm={() => void cancel()}
          onClose={() => setAsking(false)}
        >
          <p className="m-0">{s('cancel-body')}</p>
        </DocumentDialog>
      ) : null}
    </>
  );
}
