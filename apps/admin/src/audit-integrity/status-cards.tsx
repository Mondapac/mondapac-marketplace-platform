'use client';

import { Badge, Banner, Button, Card, LinkButton, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { isRunning, MANY_WAITING, type IntegrityStatus } from './types.ts';

const CHECK_TONE: Readonly<Record<IntegrityStatus['state'], BadgeTone>> = {
  findings: 'critical',
  never: 'neutral',
  overdue: 'attention',
  unfinished: 'attention',
  cleared: 'attention',
  'nothing-found': 'success',
};
const SEALING_TONE: Readonly<Record<IntegrityStatus['sealing']['state'], BadgeTone>> = {
  stopped: 'critical',
  behind: 'attention',
  never: 'neutral',
  'up-to-date': 'success',
};
const COPY_TONE: Readonly<Record<IntegrityStatus['outsideCopy']['state'], BadgeTone>> = {
  mismatch: 'critical',
  unreadable: 'attention',
  'not-sent': 'attention',
  overdue: 'attention',
  matches: 'success',
  'not-set-up': 'neutral',
  unknown: 'neutral',
};
/** The worker starts a check that was asked for within seconds. */
const LATE_MS = 5 * 60_000;

/**
 * How the audit log stands: the last check, the sealing and the copy outside the server. Green says
 * what the last look found, with its age, never that the log is intact; and an answer that is not of
 * now shows no state at all.
 */
export function StatusCards({
  status,
  known,
  now,
  readAt,
  canSeeAlerts,
  zone,
  onOpen,
  onProblems,
}: {
  readonly status: IntegrityStatus;
  readonly known: boolean;
  readonly now: number;
  readonly readAt: number;
  readonly canSeeAlerts: boolean;
  readonly zone: string;
  readonly onOpen: (checkId: string) => void;
  readonly onProblems: () => void;
}) {
  const t = useTranslations('audit-integrity.status');
  const { relativeTime, dateTime } = usePanelFormat();
  const exact = (at: number) =>
    dateTime(at, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone });
  // The clocks of the server and of this computer may differ a little: never "in 3 seconds".
  const ago = (iso: string) => relativeTime(new Date(iso), Math.max(now, Date.parse(iso)));
  const when = (iso: string | null) =>
    iso === null ? (
      t('never')
    ) : (
      <time dateTime={iso}>
        {ago(iso)}
        <span className="block text-sm font-normal text-fg-muted">{exact(Date.parse(iso))}</span>
      </time>
    );
  const { state, last, lastComplete, lastCompleteFull, openRequest, sealing, outsideCopy } = status;
  const { s1, s2, s3 } = status.openFindings;
  const words = known
    ? {
        check: t(`check.state.${state}`),
        sealing: t(`sealing.state.${sealing.state}`),
        copy: t(`copy.state.${outsideCopy.state}`),
      }
    : { check: t('unknown'), sealing: t('unknown'), copy: t('unknown') };
  const run = (check: IntegrityStatus['last'], words = t('open-newest')) => (
    <>
      {when(check?.startedAt ?? null)}
      {check === null || check.sealsChecked === null ? null : (
        <span className="block text-sm font-normal text-fg-muted">
          {t('records', { count: check.sealsChecked })}
        </span>
      )}
      {check === null ? null : (
        <Button variant="link" size="sm" onClick={() => onOpen(check.id)}>
          {words}
        </Button>
      )}
    </>
  );
  const problems = status.foundByCheck ? (
    <Button variant="link" size="sm" onClick={onProblems}>
      {t('show')}
    </Button>
  ) : null;
  const firstSteps = (
    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      {canSeeAlerts ? (
        <LinkButton size="sm" variant="secondary" href="/security/alerts?view=open">
          {t('alerts')}
        </LinkButton>
      ) : null}
      {problems}
    </div>
  );
  const waiting =
    sealing.waiting >= MANY_WAITING
      ? t('sealing.count-many', { count: MANY_WAITING })
      : t('sealing.count', { count: sealing.waiting });
  const quick = lastComplete?.kind === 'incremental' ? lastComplete : null;
  const asked = openRequest === null ? '' : exact(Date.parse(openRequest.requestedAt));
  return (
    <section aria-label={t('region')} className="flex flex-col gap-4">
      {/* Polite and kept mounted: also the way back to a good state is read out. */}
      <p className="sr-only" aria-live="polite">
        {t('announce', words)}
      </p>
      {known ? null : (
        <Banner tone="attention">{t('refresh-failed', { time: exact(readAt) })}</Banner>
      )}
      {s1 > 0 ? (
        <Banner tone="critical" title={t('s1-title')}>
          <p>{t('s1', { count: s1 })}</p>
          {firstSteps}
        </Banner>
      ) : null}
      {s2 > 0 ? (
        <Banner tone="attention" title={t('s2-title')}>
          <p>{t('s2', { count: s2 })}</p>
          {s1 > 0 ? null : firstSteps}
        </Banner>
      ) : null}
      {known && last !== null && isRunning(last, now) ? (
        <Banner tone="info">{t('running', { time: exact(Date.parse(last.startedAt)) })}</Banner>
      ) : known && openRequest !== null ? (
        now - Date.parse(openRequest.requestedAt) > LATE_MS ? (
          <Banner tone="attention">{t('asked-late', { time: asked })}</Banner>
        ) : (
          <Banner tone="info">{t('asked', { time: asked })}</Banner>
        )
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <StateCard
          title={t('check.title')}
          tone={
            known ? (state === 'findings' && s1 === 0 ? 'attention' : CHECK_TONE[state]) : 'neutral'
          }
          state={words.check}
          help={known ? t(`check.help.${state}`, { count: s1 + s2 + s3 }) : null}
          more={
            known && state === 'findings' ? (
              <>
                {status.overdue ? (
                  <p className="text-sm text-fg-muted">{t('check.help.overdue')}</p>
                ) : null}
                {s1 + s2 === 0 ? <div>{problems}</div> : null}
              </>
            ) : null
          }
          facts={[
            [t('check.full'), run(lastCompleteFull, t('open-full'))],
            ...(quick === null ? [] : [[t('check.quick'), run(quick, t('open-quick'))] as const]),
            ...(state === 'unfinished' ? [[t('check.newest'), run(last)] as const] : []),
          ]}
        />
        <StateCard
          title={t('sealing.title')}
          tone={known ? SEALING_TONE[sealing.state] : 'neutral'}
          state={words.sealing}
          help={known ? t(`sealing.help.${sealing.state}`) : null}
          facts={[
            [t('sealing.last'), when(sealing.lastSealedAt)],
            [t('sealing.waiting'), known ? waiting : t('unknown')],
          ]}
        />
        <StateCard
          title={t('copy.title')}
          tone={known ? COPY_TONE[outsideCopy.state] : 'neutral'}
          state={words.copy}
          help={known ? t(`copy.help.${outsideCopy.state}`) : null}
          facts={
            outsideCopy.state === 'not-set-up'
              ? []
              : [[t('copy.last'), when(outsideCopy.lastComparedAt)]]
          }
        />
      </div>
    </section>
  );
}

function StateCard({
  title,
  tone,
  state,
  help,
  more = null,
  facts,
}: {
  readonly title: string;
  readonly tone: BadgeTone;
  readonly state: string;
  readonly help: string | null;
  readonly more?: ReactNode;
  readonly facts: readonly (readonly [label: string, value: ReactNode])[];
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-fg">{title}</h2>
        <Badge tone={tone}>{state}</Badge>
      </div>
      {facts.length === 0 ? null : (
        <dl className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {help === null ? null : <p className="text-sm text-fg-muted">{help}</p>}
      {more}
    </Card>
  );
}
