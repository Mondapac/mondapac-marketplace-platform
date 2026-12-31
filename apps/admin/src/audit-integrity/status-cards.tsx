'use client';

import { Badge, Banner, Button, Card, type BadgeTone } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import { MANY_WAITING, type IntegrityStatus } from './types.ts';

const CHECK_TONE: Readonly<Record<IntegrityStatus['state'], BadgeTone>> = {
  findings: 'critical',
  never: 'neutral',
  overdue: 'attention',
  unfinished: 'attention',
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
  zone,
  onOpen,
  onProblems,
}: {
  readonly status: IntegrityStatus;
  readonly known: boolean;
  readonly now: number;
  readonly readAt: number;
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
  const run = (check: IntegrityStatus['last']) => (
    <>
      {when(check?.startedAt ?? null)}
      {check === null || check.sealsChecked === null ? null : (
        <span className="block text-sm font-normal text-fg-muted">
          {t('records', { count: check.sealsChecked })}
        </span>
      )}
      {check === null ? null : (
        <Button variant="link" size="sm" onClick={() => onOpen(check.id)}>
          {t('open-check')}
        </Button>
      )}
    </>
  );
  const problems = (
    <Button variant="link" size="sm" onClick={onProblems}>
      {t('show')}
    </Button>
  );
  const waiting =
    sealing.waiting >= MANY_WAITING
      ? t('sealing.count-many', { count: MANY_WAITING })
      : t('sealing.count', { count: sealing.waiting });
  const sameCheck = lastComplete === null || lastComplete.id === lastCompleteFull?.id;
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
          {problems}
        </Banner>
      ) : null}
      {s2 > 0 ? (
        <Banner tone="attention" title={t('s2-title')}>
          <p>{t('s2', { count: s2 })}</p>
          {s1 > 0 ? null : problems}
        </Banner>
      ) : null}
      {known && last?.state === 'running' && state !== 'unfinished' ? (
        <Banner tone="info">{t('running', { ago: ago(last.startedAt) })}</Banner>
      ) : known && openRequest !== null ? (
        now - Date.parse(openRequest.requestedAt) > LATE_MS ? (
          <Banner tone="attention">{t('asked-late', { ago: ago(openRequest.requestedAt) })}</Banner>
        ) : (
          <Banner tone="info">{t('asked', { ago: ago(openRequest.requestedAt) })}</Banner>
        )
      ) : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <StateCard
          title={t('check.title')}
          tone={known ? CHECK_TONE[state] : 'neutral'}
          state={words.check}
          help={known ? t(`check.help.${state}`, { count: s1 + s2 + s3 }) : null}
          facts={[
            [t('check.full'), run(lastCompleteFull)],
            ...(sameCheck ? [] : [[t('check.quick'), run(lastComplete)] as const]),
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
  facts,
}: {
  readonly title: string;
  readonly tone: BadgeTone;
  readonly state: string;
  readonly help: string | null;
  readonly facts: readonly (readonly [label: string, value: ReactNode])[];
}) {
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold text-fg">{title}</h2>
        <Badge tone={tone}>{state}</Badge>
      </div>
      {facts.length === 0 ? null : (
        <dl className="grid grid-cols-2 gap-4">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-sm text-fg-muted">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {help === null ? null : <p className="text-sm text-fg-muted">{help}</p>}
    </Card>
  );
}
