'use client';

import {
  Banner,
  Button,
  CheckboxRow,
  Dialog,
  LoadError,
  RadioGroup,
  Spinner,
  TextAreaField,
  TextField,
  toast,
} from '@mondapac/ui';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { instantToLocal } from '../../content/slides/zone-time.ts';
import { instantInZone } from '../../shared/format.ts';
import { useBuilderCalls, type BuilderOutcome } from './builder-calls.ts';
import { ChangeList, ConflictBanners } from './change-list.tsx';
import type { BuilderPlan, Library, PlanConflict, Program, PublishCheck } from './types.ts';
import type { PieceText } from './use-piece-text.ts';

/** The most a reason may hold (the API's bound). */
export const REASON_MAX = 500;

/** The first whole day at or after an instant, as a datetime-local value on the clock of `zone`. */
export function dayFrom(iso: string, zone: string): string {
  const local = instantToLocal(iso, zone);
  if (local === '' || local.endsWith('T00:00')) return local;
  const next = new Date(`${local.slice(0, 10)}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return `${next.toISOString().slice(0, 10)}T00:00`;
}

/**
 * Publish: what changes for the members, whether anything stops it, when it starts and when the
 * version before comes back, and a reason. The server checks everything again and may ask a fresh
 * two-step code in place. It publishes the draft that was reviewed here; a draft saved since is
 * refused.
 */
export function PublishDialog({
  program,
  plan,
  library,
  text,
  csrfToken,
  onClose,
}: {
  readonly program: Program;
  readonly plan: BuilderPlan;
  readonly library: Library;
  readonly text: PieceText;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('memberships.builder');
  const p = useTranslations('memberships.builder.publish');
  const te = useTranslations('memberships.error');
  const locale = useLocale();
  const router = useRouter();
  const calls = useBuilderCalls(csrfToken);
  const [check, setCheck] = useState<PublishCheck | 'loading' | 'failed'>('loading');
  const [when, setWhen] = useState<'now' | 'later'>('now');
  const [startsAt, setStartsAt] = useState('');
  const [withReturn, setWithReturn] = useState(false);
  const [endsAt, setEndsAt] = useState('');
  const [reason, setReason] = useState('');
  const [applyNow, setApplyNow] = useState(false);
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Extract<
    BuilderOutcome<unknown>,
    { kind: 'refused' }
  > | null>(null);
  const alert = useRef<HTMLDivElement>(null);

  async function load() {
    setCheck('loading');
    const outcome = await calls.publishCheck(plan.id);
    if (outcome.kind === 'refused') setCheck('failed');
    if (outcome.kind !== 'ok') return;
    setCheck(outcome.body);
    if (outcome.body.earliestStart !== null) {
      setWhen('later');
      setStartsAt(dayFrom(outcome.body.earliestStart, outcome.body.timeZone));
    }
  }
  useEffect(() => void load(), []);
  useEffect(() => {
    if (refused !== null) alert.current?.focus();
  }, [refused]);

  const ready = typeof check === 'object' ? check : null;
  const later = when === 'later';
  const refusedAt = (path: string): string | undefined => {
    const code = refused?.fields.find((field) => field.path === path)?.code;
    if (code === undefined) return undefined;
    return p.has(`time-error.${code}` as 'time-error.too-soon')
      ? p(`time-error.${code}` as 'time-error.notice', { days: ready?.noticeDays ?? 0 })
      : te('invalid');
  };
  const reasonWrong = reason.trim() === '' || [...reason.trim()].length > REASON_MAX;
  const waiting = ready?.schedule?.state === 'scheduled';
  const blocked =
    ready !== null && (waiting || ready.conflicts.some((conflict) => conflict.blocking));
  const stale = refused?.problem === 'stale';

  async function publish() {
    if (ready === null || blocked) return;
    setTried(true);
    setRefused(null);
    if (reasonWrong || (later && startsAt === '') || (withReturn && endsAt === '')) return;
    const outcome = await calls.publish(plan.id, {
      draftVersion: ready.draftVersion,
      startsAt: later ? startsAt : null,
      endsAt: withReturn ? endsAt : null,
      reason: reason.trim(),
      applyNowToMembers: applyNow && !withReturn && ready.canApplyToMembers,
    });
    if (outcome.kind === 'refused') setRefused(outcome);
    if (outcome.kind !== 'ok') return;
    const { publishedNumber, schedule, request } = outcome.body;
    const done =
      publishedNumber === null
        ? p('done-scheduled', {
            when: instantInZone(schedule?.startsAt ?? null, locale, ready.timeZone),
          })
        : p(program.status === 'on' ? 'done-live' : 'done-off', { number: publishedNumber });
    toast.success(
      request === null ? done : `${done} ${p('done-reviewed', { number: request.number })}`,
    );
    onClose();
    // The page is read again: the editor starts from what the API now holds.
    router.refresh();
  }

  const conflicts: readonly PlanConflict[] =
    refused !== null && refused.conflicts.length > 0 ? refused.conflicts : (ready?.conflicts ?? []);
  const timeError = (value: string, path: string) =>
    tried && value === '' ? p('time-missing') : refusedAt(path);
  return (
    <Dialog
      open
      size="form"
      title={p('title', { name: plan.name })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {t('load-latest')}
            </Button>
          ) : (
            <Button
              loading={calls.pending && ready !== null}
              disabled={ready === null || blocked}
              onClick={() => void publish()}
            >
              {p(later ? 'schedule' : 'publish')}
            </Button>
          )}
        </>
      }
    >
      {check === 'loading' ? (
        <p role="status" className="m-0 flex items-center gap-2 text-sm text-fg-muted">
          <Spinner /> {p('loading')}
        </p>
      ) : check === 'failed' || ready === null ? (
        <LoadError
          message={t('unavailable')}
          retryLabel={p('retry')}
          onRetry={() => void load()}
          className="flex flex-col items-start gap-3"
        />
      ) : (
        <div className="flex min-w-0 flex-col gap-5">
          {refused === null || (refused.conflicts.length > 0 && !stale) ? null : (
            <div ref={alert} tabIndex={-1} className="outline-none">
              <Banner tone="critical">
                {stale ? p('stale') : te(refused.problem as 'unknown')}
              </Banner>
            </div>
          )}
          {waiting ? <Banner tone="attention">{te('schedule-open')}</Banner> : null}
          {ready.draftIsOld ? (
            <Banner tone="attention">
              {t('stale-basis', {
                basis: plan.draft?.basedOnNumber ?? 0,
                live: ready.baseNumber ?? 0,
              })}
            </Banner>
          ) : null}
          <ConflictBanners conflicts={conflicts} plans={program.plans} />
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="m-0 text-sm font-medium text-fg">
              {ready.baseNumber === null ? p('first') : p('changes', { number: ready.baseNumber })}
            </h3>
            <ChangeList changes={ready.changes} library={library} text={text} />
          </section>
          <p className="m-0 text-sm text-fg">
            {p(ready.everyoneElse ? 'members-default' : 'members', {
              count: ready.members,
              audience: program.audience,
            })}
          </p>
          {ready.earliestStart === null ? null : (
            <Banner tone="attention">
              {p('notice', {
                when: instantInZone(ready.earliestStart, locale, ready.timeZone),
                audience: program.audience,
                days: ready.noticeDays,
              })}
            </Banner>
          )}
          <RadioGroup
            legend={p('when')}
            name="publish-when"
            value={when}
            disabled={calls.pending}
            options={[
              { value: 'now', label: p('now'), disabled: ready.earliestStart !== null },
              { value: 'later', label: p('later') },
            ]}
            onChange={(next) => setWhen(next === 'later' ? 'later' : 'now')}
          />
          {later ? (
            <TextField
              label={p('starts')}
              type="datetime-local"
              value={startsAt}
              help={p('zone', { zone: ready.timeZone })}
              error={timeError(startsAt, 'startsAt')}
              onChange={(event) => setStartsAt(event.target.value)}
            />
          ) : null}
          {ready.baseNumber === null ? null : (
            <CheckboxRow
              label={p('with-return', { number: ready.baseNumber })}
              checked={withReturn}
              onChange={(event) => setWithReturn(event.target.checked)}
            />
          )}
          {withReturn ? (
            <TextField
              label={p('ends')}
              type="datetime-local"
              value={endsAt}
              help={p('zone', { zone: ready.timeZone })}
              error={timeError(endsAt, 'endsAt')}
              onChange={(event) => setEndsAt(event.target.value)}
            />
          ) : null}
          {ready.canApplyToMembers && !withReturn ? (
            <CheckboxRow
              label={p('apply-now')}
              help={p('apply-now-help')}
              checked={applyNow}
              onChange={(event) => setApplyNow(event.target.checked)}
            />
          ) : null}
          <TextAreaField
            label={p('reason')}
            rows={2}
            value={reason}
            error={
              tried && reasonWrong ? te('field.reason', { max: REASON_MAX }) : refusedAt('reason')
            }
            onChange={(event) => setReason(event.target.value)}
          />
          {ready.reviewed ? <p className="m-0 text-sm text-fg-muted">{p('reviewed')}</p> : null}
        </div>
      )}
    </Dialog>
  );
}
