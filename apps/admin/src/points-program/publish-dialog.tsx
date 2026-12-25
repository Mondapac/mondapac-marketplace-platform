'use client';

import {
  Banner,
  Button,
  Dialog,
  LoadError,
  RadioGroup,
  SkeletonRows,
  TextField,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { dayInZone } from '../shared/format.ts';
import type { PointsProblem } from './commands.ts';
import type { PointsProgram, ProgramDraft } from './types.ts';
import { useProblemText } from './use-problem-text.ts';
import type { PreviewState } from './use-preview.ts';
import { LossList, ProgramSummary, type ProgramWords } from './words.tsx';

/**
 * The last look before a version is published: what buyers lose, what it holds and the day it
 * starts. A change that takes something away cannot start before buyers were told.
 */
export function PublishDialog({
  draft,
  program,
  preview,
  words,
  pending,
  problem,
  startProblem,
  reload,
  onRetry,
  onPublish,
  onClose,
}: {
  readonly draft: ProgramDraft;
  readonly program: PointsProgram;
  readonly preview: PreviewState;
  readonly words: ProgramWords;
  readonly pending: boolean;
  readonly problem: PointsProblem | null;
  /** The code of what the API found wrong with the day. */
  readonly startProblem: string | null;
  /** In place of Publish when what was read is out of date. */
  readonly reload: ReactNode;
  readonly onRetry: () => void;
  readonly onPublish: (startsOn: string | null) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('points-program.publish');
  const tp = useTranslations('points-program');
  const tl = useTranslations('load');
  const locale = useLocale();
  const textOf = useProblemText(program);
  const [later, setLater] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const ready = preview.kind === 'ready' ? preview.preview : null;
  const losses = ready?.losses ?? [];
  const worse = losses.length > 0;
  // The check is newer than the page: a page open since yesterday has yesterday's day.
  const earliest = ready?.earliestStart ?? program.earliestWorseStart;
  const day = typed ?? (worse ? earliest : '');
  const refused = worse && !program.limits.lossNoticeOn;
  const usable = ready !== null && ready.fields.length === 0 && !ready.unchanged && !refused;

  function publish() {
    const startsOn = worse || later ? day : null;
    if (startsOn === '') setMissing(true);
    else onPublish(startsOn);
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('cancel')}
          </Button>
          {reload ?? (
            <Button loading={pending} disabled={!usable} onClick={publish}>
              {t('publish')}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{tp(`problem.${problem}`)}</Banner>}
        {preview.kind === 'loading' || preview.kind === 'none' ? (
          <SkeletonRows label={t('checking')} rows={3} />
        ) : preview.kind === 'failed' ? (
          <LoadError message={t('check-failed')} retryLabel={tl('retry')} onRetry={onRetry} />
        ) : preview.preview.fields.length > 0 ? (
          <Banner tone="critical">{tp('problem.check')}</Banner>
        ) : preview.preview.unchanged ? (
          <Banner tone="info">{t('unchanged')}</Banner>
        ) : (
          <>
            {worse ? (
              <Banner tone={refused ? 'critical' : 'attention'} title={t('losses')}>
                <div className="flex flex-col gap-2">
                  <LossList
                    losses={losses}
                    before={program.current?.rewards ?? []}
                    after={draft.rewards}
                    words={words}
                  />
                  <p>{t(refused ? 'refused' : 'notice')}</p>
                </div>
              </Banner>
            ) : (
              <RadioGroup
                legend={t('start')}
                name="points-start"
                value={later ? 'later' : 'now'}
                options={[
                  { value: 'now', label: t('now'), help: t('now-help') },
                  { value: 'later', label: t('later'), help: t('later-help') },
                ]}
                disabled={pending}
                onChange={(value) => setLater(value === 'later')}
              />
            )}
            {(worse && !refused) || (!worse && later) ? (
              <TextField
                type="date"
                label={t('day')}
                help={
                  worse
                    ? t('day-worse', { day: dayInZone(`${earliest}T12:00:00Z`, locale, 'UTC') })
                    : t('day-help')
                }
                min={worse ? earliest : undefined}
                value={day}
                error={
                  missing
                    ? t('day-missing')
                    : startProblem === null
                      ? undefined
                      : textOf('startsOn', startProblem)
                }
                onKeyDown={(event) => {
                  // Enter would send the page's form, which opens this dialog.
                  if (event.key !== 'Enter') return;
                  event.preventDefault();
                  if (usable && !pending && reload === null) publish();
                }}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setMissing(false);
                }}
              />
            ) : null}
            <ProgramSummary terms={draft} words={words} />
            <p className="text-sm text-fg-muted">{t('code')}</p>
          </>
        )}
      </div>
    </Dialog>
  );
}
