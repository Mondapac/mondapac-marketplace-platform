'use client';

import {
  Badge,
  Banner,
  DataList,
  LoadError,
  SidePanel,
  Spinner,
  type DataListRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { ACTIVITY_PATH, VIEW_PERMISSION as ACTIVITY_PERMISSION } from '../activity-log/types.ts';
import { callApi } from '../api/client.ts';
import { SeverityBadge } from '../security-centre/parts.tsx';
import { formatInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { ResultBadge } from './checks-list.tsx';
import { CHECKS_ENDPOINT, FINDING_TYPES, type CheckDetail, type CheckFinding } from './types.ts';

const ALERT_PERMISSION = 'security.centre.view';
type Failure = 'gone' | 'denied' | 'failed';

export interface CheckPanelProps {
  /** The opened check; null: closed. */
  readonly checkId: string | null;
  readonly zone: string;
  readonly permissionKeys: readonly string[];
  readonly onClose: () => void;
}

/** One check beside the list: how it went, and each finding with its record and its alert. */
export function CheckPanel({ checkId, onClose, ...body }: CheckPanelProps) {
  const t = useTranslations('audit-integrity.check');
  const tk = useTranslations('audit-integrity.kind');
  const [check, setCheck] = useState<CheckDetail | null>(null);
  const shown = check?.id === checkId ? check : null;
  return (
    <SidePanel
      open={checkId !== null}
      onClose={onClose}
      title={shown === null ? t('title') : tk(shown.kind)}
      closeLabel={t('close')}
    >
      {checkId === null ? null : (
        <CheckBody key={checkId} checkId={checkId} check={shown} onCheck={setCheck} {...body} />
      )}
    </SidePanel>
  );
}

function CheckBody({
  checkId,
  check,
  onCheck,
  zone,
  permissionKeys,
}: Omit<CheckPanelProps, 'checkId' | 'onClose'> & {
  readonly checkId: string;
  readonly check: CheckDetail | null;
  readonly onCheck: (check: CheckDetail) => void;
}) {
  const t = useTranslations('audit-integrity.check');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void callApi<CheckDetail>('GET', `${CHECKS_ENDPOINT}/${checkId}`).then((result) => {
      if (!live) return;
      if (result.ok) {
        onCheck(result.body);
        return;
      }
      const { status } = result.failure;
      if (status === 401) window.location.assign('/session-ended');
      else setFailure(status === 404 ? 'gone' : status === 403 ? 'denied' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [checkId, onCheck, attempt]);

  // What was read a moment ago stays on show: a check that ended does not change.
  if (check !== null)
    return <CheckFacts check={check} zone={zone} permissionKeys={permissionKeys} />;
  if (failure === 'failed') {
    return (
      <LoadError
        className=""
        message={t('failed')}
        retryLabel={t('retry')}
        onRetry={() => {
          setFailure(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (failure !== null) return <Banner tone="attention">{t(failure)}</Banner>;
  return (
    <p role="status" className="flex items-center gap-2 text-fg-muted">
      <Spinner />
      {t('loading')}
    </p>
  );
}

function CheckFacts({
  check,
  zone,
  permissionKeys,
}: Pick<CheckPanelProps, 'zone' | 'permissionKeys'> & { readonly check: CheckDetail }) {
  const t = useTranslations('audit-integrity.check');
  const ti = useTranslations('audit-integrity');
  const locale = useLocale();
  const at = (iso: string) => formatInstantInZone(iso, locale, zone);
  const position = (text: string) => numberFormat(locale).format(BigInt(text));
  const { result, finishedAt, fromSeq, pinnedHead, found, foundTotal } = check;
  const rows: DataListRow[] = [
    { label: t('result'), value: <ResultBadge result={result} /> },
    { label: t('started'), value: at(check.startedAt) },
    {
      label: t('finished'),
      value:
        finishedAt === null ? null : (
          <Lines
            first={at(finishedAt)}
            second={t('took', { time: duration(check.startedAt, finishedAt, locale) })}
          />
        ),
    },
    {
      label: t('by'),
      value:
        check.trigger === 'schedule' ? (
          ti('by.schedule')
        ) : (
          <bdi>{check.requestedByName ?? ti('by.unnamed')}</bdi>
        ),
    },
    {
      label: t('records'),
      value:
        check.sealsChecked === null ? null : (
          <Lines
            first={numberFormat(locale).format(check.sealsChecked)}
            second={
              fromSeq === null || pinnedHead === null
                ? null
                : t('range', { from: position(fromSeq), to: position(pinnedHead) })
            }
          />
        ),
    },
    { label: t('copy'), value: check.anchors === null ? null : ti(`copy.${check.anchors}`) },
    {
      label: t('id'),
      value: (
        <code dir="ltr" className="font-mono text-xs wrap-anywhere">
          {check.id}
        </code>
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      {result === 'running' ? <Banner tone="info">{t('running')}</Banner> : null}
      {result === 'not-finished' || (result === 'problem-found' && check.state !== 'complete') ? (
        <Banner tone="attention">{t('not-finished')}</Banner>
      ) : null}
      <DataList missing="–" rows={rows} />
      <section className="flex flex-col gap-3 border-t border-line-row pt-4">
        <h3 className="text-sm font-semibold text-fg">{t('findings')}</h3>
        {result === 'nothing-found' && found.length > 0 ? (
          <Banner tone="attention">{t('others-open')}</Banner>
        ) : null}
        {found.length === 0 ? (
          <p className="text-fg-muted">{t(result === 'nothing-found' ? 'none' : 'none-listed')}</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {found.map((finding) => (
              <Finding
                key={finding.id}
                finding={finding}
                at={at}
                position={position}
                permissionKeys={permissionKeys}
              />
            ))}
          </ul>
        )}
        {foundTotal > found.length ? (
          <p className="text-sm text-fg-muted">
            {t('capped', { shown: found.length, total: foundTotal })}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function Finding({
  finding,
  at,
  position,
  permissionKeys,
}: {
  readonly finding: CheckFinding;
  readonly at: (iso: string) => string;
  readonly position: (text: string) => string;
  readonly permissionKeys: readonly string[];
}) {
  const t = useTranslations('audit-integrity.check');
  const tf = useTranslations('audit-integrity.finding');
  const type = FINDING_TYPES.find((one) => one === finding.type) ?? 'unknown';
  // A record that is gone has no page to open.
  const record =
    finding.auditLogId !== null &&
    type !== 'row-missing' &&
    permissionKeys.includes(ACTIVITY_PERMISSION)
      ? `${ACTIVITY_PATH}?entry=${finding.auditLogId}`
      : null;
  const alert =
    finding.alertId !== null && permissionKeys.includes(ALERT_PERMISSION)
      ? `/security/alerts/${finding.alertId}`
      : null;
  return (
    <li className="flex flex-col gap-1.5 rounded-lg border border-line p-4 text-sm">
      <span className="flex flex-wrap items-center gap-2">
        <SeverityBadge severity={finding.severity} />
        <Badge tone={finding.open ? 'attention' : 'neutral'}>
          {t(finding.open ? 'open' : 'cleared')}
        </Badge>
      </span>
      <span className="font-medium text-fg wrap-anywhere">{tf(type)}</span>
      {finding.chainSeq === null ? null : (
        <span>{t('number', { number: position(finding.chainSeq) })}</span>
      )}
      <span className="text-fg-muted">
        {t(finding.foundHere ? 'first-here' : 'first-before', { when: at(finding.firstSeenAt) })}
      </span>
      {finding.lastSeenAt === finding.firstSeenAt ? null : (
        <span className="text-fg-muted">{t('last', { when: at(finding.lastSeenAt) })}</span>
      )}
      {record === null && alert === null ? null : (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          {record === null ? null : <PageLink href={record}>{t('to-record')}</PageLink>}
          {alert === null ? null : <PageLink href={alert}>{t('to-alert')}</PageLink>}
        </span>
      )}
    </li>
  );
}

const PageLink = ({ href, children }: { readonly href: string; readonly children: string }) => (
  <a href={href} className="font-medium text-link underline">
    {children}
  </a>
);

function Lines({ first, second }: { readonly first: string; readonly second: string | null }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span>{first}</span>
      {second === null ? null : <span className="text-sm text-fg-muted">{second}</span>}
    </span>
  );
}

/** "38 seconds", "4 minutes": a check ends within 10 minutes. */
function duration(from: string, to: string, locale: string): string {
  const seconds = Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  const [value, unit] = seconds < 90 ? [seconds, 'second'] : [Math.round(seconds / 60), 'minute'];
  return numberFormat(locale, { style: 'unit', unit: unit as string, unitDisplay: 'long' }).format(
    value as number,
  );
}
