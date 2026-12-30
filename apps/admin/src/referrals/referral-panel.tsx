'use client';

import {
  Banner,
  Button,
  Card,
  DataList,
  Dialog,
  LoadError,
  RadioGroup,
  SidePanel,
  Spinner,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useCouponCommand } from '../coupons/coupon-commands.ts';
import { orderHref } from '../orders/order-href.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { referralProblemOf, type ReferralProblem } from './referral-commands.ts';
import { ReferralStatusBadge, useRewardWords } from './referral-words.tsx';
import { ReopenDialog } from './reopen-dialog.tsx';
import {
  REFERRALS_PATH,
  REFUSAL_REASONS,
  findingsOf,
  isBeingPaid,
  isBlock,
  isFixable,
  type Finding,
  type ReferralPage,
  type ReferralRow,
  type RefusalReason,
} from './types.ts';

/** After an ask the worker needs a moment: the panel reads the referral again this often. */
const LOOK_EVERY_MS = 3000;
const LOOKS = 10;
/** The worker does not look twice within this time (as the API has it). */
const CHECK_AGAIN_MS = 60_000;

/** How the worker answered what was asked here. */
type Outcome = 'approved' | 'stopped' | 'decided' | 'checked' | 'recent' | 'slow';
const OUTCOME_TONE = {
  approved: 'success',
  stopped: 'attention',
  decided: 'info',
  checked: 'info',
  recent: 'info',
  slow: 'info',
} as const;

/**
 * One referral beside the list (marketing plan PR 3.3): the two buyers, the order, what both would
 * get, why it waits and what the last check found; with Approve…, Refuse… and Check again while it
 * waits for a person. An approval carries the check shown here: another one meanwhile stops it.
 */
export function ReferralPanel({
  initial,
  currency,
  csrfToken,
  zone,
  gates,
  onClose,
  onChanged,
}: {
  readonly initial: ReferralRow;
  readonly currency: string;
  readonly csrfToken: string;
  readonly zone: string;
  readonly gates: {
    readonly decider: boolean;
    readonly customers: boolean;
    readonly orders: boolean;
  };
  readonly onClose: () => void;
  /** Something was asked or decided: the list behind reads its rows again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('buyer-referral');
  const tp = useTranslations('buyer-referral.panel');
  const tl = useTranslations('load');
  const locale = useLocale();
  const reward = useRewardWords();
  const command = useCouponCommand(csrfToken);
  const [row, setRow] = useState(initial);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<'release' | 'refuse' | 'reopen' | null>(null);
  const [problem, setProblem] = useState<ReferralProblem | null>(null);
  /** What was asked of the worker, and the check that was on the row then. */
  const [waiting, setWaiting] = useState<{
    readonly before: string | null;
    readonly release: boolean;
  } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  /** The list may be old: nothing is decided before the referral was read again. */
  const [fresh, setFresh] = useState(false);
  const live = useRef(true);
  /** A command was done, and the focus may have to move. */
  const acted = useRef(false);
  const state = useRef<HTMLDivElement>(null);
  const { id, status, people, orderId, lastCheck, holdReasons, terms } = row;

  const read = useCallback(async (): Promise<ReferralRow | null> => {
    const result = await callApi<ReferralPage>(
      'GET',
      `${REFERRALS_PATH}?view=all&q=${encodeURIComponent(id)}&pageSize=1&paging=prev-next`,
    );
    if (!live.current) return null;
    const found = result.ok ? (result.body.items[0] ?? null) : null;
    if (!result.ok && result.failure.status === 401) window.location.assign('/session-ended');
    setFailed(found === null);
    setFresh(found !== null);
    if (found !== null) setRow(found);
    return found;
  }, [id]);
  useEffect(() => {
    live.current = true;
    void read();
    return () => {
      live.current = false;
    };
  }, [read]);

  // The worker answers in a moment: read the referral again until its check is a new one.
  useEffect(() => {
    if (waiting === null) return;
    let looks = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    // The next look waits for the one before, so an older answer never replaces a newer one.
    const look = async () => {
      looks += 1;
      const now = await read();
      if (stopped) return;
      const answered =
        now !== null &&
        (now.status !== 'HELD' ||
          (now.releaseRequestedAt === null &&
            now.lastCheck !== null &&
            now.lastCheck.at !== waiting.before));
      if (!answered && looks < LOOKS) {
        timer = setTimeout(() => void look(), LOOK_EVERY_MS);
        return;
      }
      setWaiting(null);
      setOutcome(
        !answered
          ? 'slow'
          : now.status === 'QUALIFIED'
            ? 'approved'
            : now.status !== 'HELD'
              ? 'decided'
              : waiting.release
                ? 'stopped'
                : 'checked',
      );
      onChanged();
    };
    timer = setTimeout(() => void look(), LOOK_EVERY_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, read, onChanged]);

  async function ask(path: 'check' | 'release' | 'refuse' | 'reopen', body: object) {
    setProblem(null);
    setOutcome(null);
    if (
      path === 'check' &&
      lastCheck !== null &&
      Date.now() - Date.parse(lastCheck.at) < CHECK_AGAIN_MS
    ) {
      setOutcome('recent');
      return;
    }
    const answer = await command.run(`${REFERRALS_PATH}/${encodeURIComponent(id)}/${path}`, body);
    if (answer.kind === 'silent') return;
    if (answer.kind === 'failed') {
      const named = referralProblemOf(answer.failure);
      setProblem(named);
      if (
        named === 'referral-changed' ||
        named === 'referral-decided' ||
        named === 'not-reopenable'
      ) {
        setDialog(null);
        void read();
        onChanged();
      }
      return;
    }
    setDialog(null);
    acted.current = true;
    toast.success(tp(`done.${path}`));
    if (path !== 'refuse') {
      // A referral that is opened again starts with its automatic refusal as the last check.
      const before = lastCheck?.at ?? (path === 'reopen' ? row.decidedAt : null);
      setWaiting({ before, release: path === 'release' });
    }
    await read();
    onChanged();
  }

  // The button that was used is off or gone once its command is done: the state takes the focus.
  useEffect(() => {
    const at = document.activeElement;
    if (!acted.current || dialog !== null) return;
    if (at !== null && at !== document.body && !at.matches('dialog, :disabled')) return;
    acted.current = false;
    state.current?.focus();
  });

  const instant = (at: string) => formatInstantInZone(at, locale, zone);
  const link = (href: string, text: string) => (
    <a
      href={href}
      className="font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
    >
      {text}
    </a>
  );
  const person = (side: 'referrer' | 'referee') => {
    if (people === null) return tp('people-hidden');
    const account = side === 'referrer' ? people.referrerAccountId : people.refereeAccountId;
    const words = t('customer', { id: shortId(account) });
    return gates.customers ? link(`/customers/${encodeURIComponent(account)}`, words) : words;
  };
  const held = status === 'HELD';
  const paying = held && isBeingPaid(row, Date.now());
  const findings = findingsOf(row);
  const stops = (one: Finding) => isBlock(one, row.reopened !== null);
  const blocks = findings.filter(stops);
  // The worker pays over any doubt that was ever on the referral, not only the last ones.
  const doubts = [...new Set([...holdReasons, ...findings])].filter(
    (one) => !stops(one) && one !== 'REOPENED',
  );
  const stuck = command.pending || paying || waiting !== null || !fresh;
  const found = (list: readonly string[]) => (
    <ul className="list-disc ps-5">
      {list.map((one) => (
        <li key={one}>
          <span className="font-medium">{t(`finding.${one}`)}</span>
          <span className="block text-sm text-fg-muted">
            {one === 'SAME_CARD' && row.reopened !== null
              ? tp('same-card-reopened')
              : t(`finding-help.${one}`)}
          </span>
        </li>
      ))}
    </ul>
  );

  return (
    <SidePanel
      open
      onClose={onClose}
      title={t('row-name', { id: shortId(id) })}
      closeLabel={tp('close')}
    >
      <div className="flex min-h-full flex-col gap-4">
        <div
          ref={state}
          tabIndex={-1}
          className="flex flex-wrap items-center gap-2 rounded-md focus-visible:outline-2 focus-visible:outline-focus"
        >
          <ReferralStatusBadge row={row} />
          {waiting === null ? null : (
            <span role="status" className="inline-flex items-center gap-2 text-sm text-fg-muted">
              <Spinner />
              {tp('checking')}
            </span>
          )}
        </div>
        {failed ? (
          <LoadError message={tp('failed')} retryLabel={tl('retry')} onRetry={() => void read()} />
        ) : null}
        {problem === null || dialog !== null ? null : (
          <Banner tone="critical">{t(`problem.${problem}`)}</Banner>
        )}
        {outcome === null ? null : (
          <div role="status">
            <Banner tone={OUTCOME_TONE[outcome]}>{tp(`outcome.${outcome}`)}</Banner>
          </div>
        )}
        {paying ? <Banner tone="info">{tp('paying')}</Banner> : null}
        {held ? (
          <Card title={tp('why')}>
            {findings.length === 0 ? <p>{tp('clear')}</p> : found(findings)}
            <div className="flex flex-col gap-1 text-sm text-fg-muted">
              <p>
                {lastCheck === null
                  ? tp('no-check')
                  : tp('checked', { when: instant(lastCheck.at) })}
              </p>
              {row.heldAt === null ? null : (
                <p>
                  {tp('since', {
                    when: instant(row.heldAt),
                    why: listText(
                      holdReasons.map((one) => t(`finding.${one}`)),
                      locale,
                    ),
                  })}
                </p>
              )}
            </div>
            {blocks.length === 0 ? null : (
              <Banner tone="attention">
                {tp(blocks.every(isFixable) ? 'blocked-fixable' : 'blocked')}
              </Banner>
            )}
          </Card>
        ) : null}
        <Card title={tp('details')}>
          <DataList
            missing="—"
            rows={[
              { label: tp('referrer'), value: person('referrer') },
              { label: tp('referee'), value: person('referee') },
              {
                label: tp('order'),
                value:
                  orderId === null
                    ? null
                    : gates.orders
                      ? link(orderHref(orderId), t('order', { id: shortId(orderId) }))
                      : t('order', { id: shortId(orderId) }),
              },
              { label: tp('joined'), value: instant(row.joinedAt) },
              ...(status === 'PENDING'
                ? [{ label: tp('expires'), value: instant(row.expiresAt) }]
                : []),
              ...(row.dueAt === null
                ? []
                : [{ label: tp('due'), value: tp('due-value', { when: instant(row.dueAt) }) }]),
              ...(row.decidedAt === null
                ? []
                : [
                    {
                      label: tp('decided'),
                      value: tp(row.decidedByPerson ? 'decided-admin' : 'decided-system', {
                        when: instant(row.decidedAt),
                      }),
                    },
                  ]),
              ...(row.rejectReason === null
                ? []
                : [{ label: tp('refused-for'), value: t(`rejected.${row.rejectReason}`) }]),
              ...(row.reopened === null
                ? []
                : [
                    {
                      label: tp('reopened'),
                      value: tp('reopened-value', {
                        when: instant(row.reopened.at),
                        why: t(`reopen.reason.${row.reopened.reason}`),
                      }),
                    },
                    { label: tp('refused-before'), value: t(`rejected.${row.reopened.from}`) },
                    {
                      label: t('reopen.ticket'),
                      value: <bdi className="break-all">{row.reopened.ticketRef}</bdi>,
                    },
                  ]),
              ...(terms === null
                ? []
                : [
                    { label: tp('referrer-gets'), value: reward(terms.referrer, currency) },
                    { label: tp('referee-gets'), value: reward(terms.referee, currency) },
                  ]),
              ...(row.costMinor === null
                ? []
                : [{ label: tp('cost'), value: formatMinor(row.costMinor, currency, locale) }]),
            ]}
          />
          {terms?.testMode === true ? (
            <p className="text-sm text-fg-muted">{tp('test-terms')}</p>
          ) : null}
        </Card>
        {held && gates.decider ? (
          <div className="flex flex-wrap gap-2">
            <Button disabled={stuck || blocks.length > 0} onClick={() => setDialog('release')}>
              {tp('release')}
            </Button>
            <Button variant="destructive" disabled={stuck} onClick={() => setDialog('refuse')}>
              {tp('refuse')}
            </Button>
            <Button variant="secondary" disabled={stuck} onClick={() => void ask('check', {})}>
              {t('compare.one')}
            </Button>
          </div>
        ) : null}
        {status === 'REJECTED' && gates.decider ? (
          row.reopened === null && orderId !== null ? (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={stuck}
                onClick={() => {
                  setProblem(null);
                  setDialog('reopen');
                }}
              >
                {tp('reopen')}
              </Button>
            </div>
          ) : (
            <p className="text-sm text-fg-muted">
              {tp(row.reopened === null ? 'no-order-to-reopen' : 'reopened-once')}
            </p>
          )
        ) : null}
      </div>
      {dialog === 'reopen' && row.rejectReason !== null ? (
        <ReopenDialog
          refusedFor={row.rejectReason}
          pending={command.pending}
          problem={problem}
          onClose={() => setDialog(null)}
          onReopen={(body) => void ask('reopen', body)}
        />
      ) : null}
      {dialog === 'release' ? (
        <Dialog
          open
          title={tp('release-dialog.title')}
          onClose={() => (command.pending ? undefined : setDialog(null))}
          actions={
            <>
              <Button
                variant="secondary"
                disabled={command.pending}
                onClick={() => setDialog(null)}
              >
                {tp('cancel')}
              </Button>
              <Button
                loading={command.pending}
                onClick={() => void ask('release', { seenCheckAt: lastCheck?.at ?? null })}
              >
                {tp('release-dialog.action')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
            <p>{tp('release-dialog.body')}</p>
            {terms === null ? null : (
              <DataList
                missing=""
                rows={[
                  { label: tp('referrer-gets'), value: reward(terms.referrer, currency) },
                  { label: tp('referee-gets'), value: reward(terms.referee, currency) },
                ]}
              />
            )}
            {doubts.length === 0 ? null : (
              <>
                <p>{tp('release-dialog.doubts')}</p>
                {found(doubts)}
              </>
            )}
          </div>
        </Dialog>
      ) : null}
      {dialog === 'refuse' ? (
        <RefuseDialog
          final={row.reopened !== null}
          pending={command.pending}
          problem={problem}
          onClose={() => setDialog(null)}
          onRefuse={(reason) => void ask('refuse', { reason })}
        />
      ) : null}
    </SidePanel>
  );
}

function RefuseDialog({
  final,
  pending,
  problem,
  onClose,
  onRefuse,
}: {
  /** It was opened again before, so nobody can open it a second time. */
  readonly final: boolean;
  readonly pending: boolean;
  readonly problem: ReferralProblem | null;
  readonly onClose: () => void;
  readonly onRefuse: (reason: RefusalReason) => void;
}) {
  const t = useTranslations('buyer-referral');
  const tr = useTranslations('buyer-referral.panel.refuse-dialog');
  const [reason, setReason] = useState<RefusalReason | null>(null);
  const [tried, setTried] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      title={tr('title')}
      onClose={() => (pending ? undefined : onClose())}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            {t('panel.cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            loading={pending}
            onClick={() => {
              if (reason !== null) return onRefuse(reason);
              setTried(true);
              options.current?.querySelector('input')?.focus();
            }}
          >
            {tr('action')}
          </Button>
        </>
      }
    >
      <div ref={options} className="flex flex-col gap-4">
        {problem === null ? null : <Banner tone="critical">{t(`problem.${problem}`)}</Banner>}
        <p>{tr(final ? 'body-final' : 'body')}</p>
        <RadioGroup
          legend={tr('reason')}
          name="refusal-reason"
          value={reason ?? ''}
          disabled={pending}
          options={REFUSAL_REASONS.map((value) => ({ value, label: t(`rejected.${value}`) }))}
          onChange={(value) => setReason(REFUSAL_REASONS.find((one) => one === value) ?? null)}
          error={tried && reason === null ? tr('reason-required') : undefined}
        />
      </div>
    </Dialog>
  );
}
