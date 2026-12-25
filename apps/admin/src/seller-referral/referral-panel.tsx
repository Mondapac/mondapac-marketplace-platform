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
import { formatInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { sellerReferralProblemOf } from './commands.ts';
import {
  CLOSED_FOR,
  SELLER_REFERRALS_PATH,
  hasReward,
  isCheckFresh,
  type ClosedFor,
  type SellerProgram,
  type SellerReferral,
  type SellerReferralRow,
} from './types.ts';
import { RewardLines, SellerReferralBadge, rewardWordOf, useCommissionWords } from './words.tsx';

/**
 * One shop referral beside the list (marketing plan PR 3.7): the two shops, the sales next to the
 * goal, what both get and why it waits; with Approve… while it waits for a person, and Close… for
 * every one that is not closed. A decision carries the version shown here.
 */
export function SellerReferralPanel({
  initial,
  program,
  csrfToken,
  zone,
  manager,
  canOpenSellers,
  onClose,
  onChanged,
}: {
  readonly initial: SellerReferralRow;
  readonly program: Pick<SellerProgram, 'enabled' | 'rewardsAllowed'>;
  readonly csrfToken: string;
  readonly zone: string;
  readonly manager: boolean;
  readonly canOpenSellers: boolean;
  readonly onClose: () => void;
  /** It was decided, or found changed: the list behind reads its rows again. */
  readonly onChanged: () => void;
}) {
  const t = useTranslations('seller-referral');
  const tp = useTranslations('seller-referral.panel');
  const tl = useTranslations('load');
  const locale = useLocale();
  const reward = useCommissionWords();
  const command = useCouponCommand(csrfToken);
  const [row, setRow] = useState<SellerReferral>(initial);
  const [failed, setFailed] = useState(false);
  const [dialog, setDialog] = useState<{
    readonly kind: 'approve' | 'close';
    /** As it was when the admin chose: a later read never changes what they decide on. */
    readonly on: SellerReferral;
  } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The list may be old: nothing is decided before the referral was read again. */
  const [fresh, setFresh] = useState(false);
  const live = useRef(true);
  const path = `${SELLER_REFERRALS_PATH}/${encodeURIComponent(initial.id)}`;

  const read = useCallback(async () => {
    setFresh(false);
    setFailed(false);
    const result = await callApi<SellerReferral>('GET', path);
    if (!live.current) return;
    if (!result.ok && result.failure.status === 401) window.location.assign('/session-ended');
    setFailed(!result.ok);
    setFresh(result.ok);
    if (result.ok) setRow(result.body);
  }, [path]);
  useEffect(() => {
    live.current = true;
    void read();
    return () => {
      live.current = false;
    };
  }, [read]);

  async function decide(on: SellerReferral, decision: 'approve' | 'reject', reason?: ClosedFor) {
    setProblem(null);
    const answer = await command.run<SellerReferral>(`${path}/decision`, {
      expectedVersion: on.version,
      decision,
      ...(reason === undefined ? {} : { reason }),
    });
    if (answer.kind === 'silent') return;
    if (answer.kind === 'done') {
      setDialog(null);
      setRow(answer.body);
      toast.success(tp(`done.${decision}`));
      onChanged();
      return;
    }
    const named = sellerReferralProblemOf(answer.failure);
    setProblem(t(named === 'changed' ? 'problem.referral-changed' : `problem.${named}`));
    if (named === 'changed' || named === 'decided') {
      setDialog(null);
      void read();
      onChanged();
    }
  }

  const { status, terms } = row;
  const instant = (at: string) => formatInstantInZone(at, locale, zone);
  const money = (minor: string) => formatMinor(minor, terms.currency, locale);
  const shop = (id: string, name: string | null) => {
    const words = name ?? t('shop-unnamed', { id: shortId(id) });
    return canOpenSellers ? (
      <a
        href={`/sellers/${encodeURIComponent(id)}`}
        className="font-medium text-link underline wrap-anywhere focus-visible:outline-2 focus-visible:outline-focus"
      >
        {words}
      </a>
    ) : (
      words
    );
  };
  const held = status === 'HELD';
  const over = status === 'EXPIRED' || status === 'REJECTED';
  const checked = isCheckFresh(row, Date.now());
  const why = !program.enabled ? 'blocked-off' : checked ? null : 'blocked-old';
  const stuck = command.pending || !fresh;
  const doubtsOf = ({ holdReasons }: SellerReferral) => (
    <ul className="list-disc ps-5">
      {holdReasons.map((one) => (
        <li key={one}>
          <span className="font-medium">{t(`held-for.${one}`)}</span>
          <span className="block text-sm text-fg-muted">{t(`held-help.${one}`)}</span>
        </li>
      ))}
    </ul>
  );
  const error = problem === null ? null : <Banner tone="critical">{problem}</Banner>;
  const cancel = () => {
    if (command.pending) return;
    setDialog(null);
    setProblem(null);
  };
  const when = (label: string, at: string | null) =>
    at === null ? [] : [{ label: tp(label), value: instant(at) }];

  return (
    <SidePanel
      open
      onClose={onClose}
      title={initial.shopName ?? t('shop-unnamed', { id: shortId(row.sellerId) })}
      closeLabel={tp('close')}
    >
      <div className="flex min-h-full flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <SellerReferralBadge status={status} />
          {fresh || failed ? null : (
            <span role="status" className="inline-flex items-center gap-2 text-sm text-fg-muted">
              <Spinner />
              {tp('loading')}
            </span>
          )}
        </div>
        {failed ? (
          <LoadError message={tp('failed')} retryLabel={tl('retry')} onRetry={() => void read()} />
        ) : null}
        {dialog === null ? error : null}
        {held ? (
          <Card title={tp('why')}>
            {doubtsOf(row)}
            <p className="text-sm text-fg-muted">
              {row.countedAt === null
                ? tp('no-check')
                : tp('checked', { when: instant(row.countedAt) })}
            </p>
            {why === null || !manager ? null : <Banner tone="attention">{tp(why)}</Banner>}
          </Card>
        ) : null}
        <Card title={tp('details')}>
          <DataList
            missing="—"
            rows={[
              { label: tp('shop'), value: shop(row.sellerId, initial.shopName) },
              {
                label: tp('referrer'),
                value: shop(row.referringSellerId, initial.referringShopName),
              },
              {
                label: tp('sales'),
                value: tp('sales-value', {
                  sales: money(row.countedMinor),
                  goal: money(terms.goalMinor),
                }),
              },
              ...when('joined', row.joinedAt),
              ...when('approved', row.approvedAt),
              ...when('ends', row.goalEndsAt),
              ...when('reached', row.goalReachedAt),
              ...(row.decidedAt === null
                ? []
                : [
                    {
                      label: tp('decided'),
                      value: tp(
                        row.decidedByAccountId === null ? 'decided-system' : 'decided-admin',
                        { when: instant(row.decidedAt) },
                      ),
                    },
                  ]),
              ...(row.rejectReason === null
                ? []
                : [{ label: tp('closed-for'), value: t(`closed-for.${row.rejectReason}`) }]),
            ]}
          />
        </Card>
        <Card title={tp('rewards')}>
          <DataList
            missing="—"
            rows={[
              { label: tp('state'), value: t(`reward-state.${rewardWordOf(row)}`) },
              {
                label: tp(over ? 'referrer-offered' : 'referrer-gets'),
                value:
                  status === 'REACHED' && !row.referrerRewarded ? (
                    tp('limit-used')
                  ) : (
                    <RewardLines lines={reward(terms.referrer, terms.currency)} />
                  ),
              },
              {
                label: tp(over ? 'shop-offered' : 'shop-gets'),
                value: <RewardLines lines={reward(terms.shop, terms.currency)} />,
              },
              ...when('early', row.earlyRateAt),
              { label: tp('version'), value: t('row-version', { version: terms.version }) },
            ]}
          />
          {program.rewardsAllowed || status === 'REJECTED' ? null : (
            <p className="text-sm text-fg-muted">{tp('rewards-wait')}</p>
          )}
        </Card>
        {manager && status !== 'REJECTED' ? (
          <div className="flex flex-wrap gap-2">
            {held ? (
              <Button
                disabled={stuck || why !== null}
                onClick={() => setDialog({ kind: 'approve', on: row })}
              >
                {tp('approve')}
              </Button>
            ) : null}
            <Button
              variant="destructive"
              disabled={stuck}
              onClick={() => setDialog({ kind: 'close', on: row })}
            >
              {tp('reject')}
            </Button>
          </div>
        ) : null}
      </div>
      {dialog?.kind === 'approve' ? (
        <Dialog
          open
          title={tp('approve-dialog.title')}
          onClose={cancel}
          actions={
            <>
              <Button variant="secondary" disabled={command.pending} onClick={cancel}>
                {tp('cancel')}
              </Button>
              <Button loading={command.pending} onClick={() => void decide(dialog.on, 'approve')}>
                {tp('approve-dialog.action')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {error}
            <p>{tp('approve-dialog.body')}</p>
            <p>{tp('approve-dialog.doubts')}</p>
            {doubtsOf(dialog.on)}
            {program.rewardsAllowed ? null : <p>{tp('rewards-wait')}</p>}
            <p className="text-sm text-fg-muted">{t('program.dialog.code')}</p>
          </div>
        </Dialog>
      ) : null}
      {dialog?.kind === 'close' ? (
        <CloseDialog
          pending={command.pending}
          error={error}
          taken={hasReward(dialog.on)}
          reached={dialog.on.status === 'REACHED'}
          onCancel={cancel}
          onReject={(reason) => void decide(dialog.on, 'reject', reason)}
        />
      ) : null}
    </SidePanel>
  );
}

function CloseDialog({
  pending,
  error,
  taken,
  reached,
  onCancel,
  onReject,
}: {
  readonly pending: boolean;
  readonly error: React.ReactNode;
  /** A reward was given: closing it takes back what is left, with a two-step code. */
  readonly taken: boolean;
  /** Its reward may be on its way at this moment. */
  readonly reached: boolean;
  readonly onCancel: () => void;
  readonly onReject: (reason: ClosedFor) => void;
}) {
  const t = useTranslations('seller-referral');
  const tr = useTranslations('seller-referral.panel.close-dialog');
  const [reason, setReason] = useState<ClosedFor | null>(null);
  const [tried, setTried] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  return (
    <Dialog
      open
      title={tr('title')}
      onClose={onCancel}
      actions={
        <>
          <Button variant="secondary" disabled={pending} onClick={onCancel}>
            {t('panel.cancel')}
          </Button>
          <Button
            variant="destructive-solid"
            loading={pending}
            onClick={() => {
              if (reason !== null) return onReject(reason);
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
        {error}
        <p>{tr(taken || reached ? 'body-given' : 'body')}</p>
        <RadioGroup
          legend={tr('reason')}
          name="closed-for"
          value={reason ?? ''}
          disabled={pending}
          options={CLOSED_FOR.map((value) => ({ value, label: t(`closed-for.${value}`) }))}
          onChange={(value) => setReason(CLOSED_FOR.find((one) => one === value) ?? null)}
          note={
            tried && reason === null ? (
              <span role="alert" className="text-critical-fg">
                {tr('reason-required')}
              </span>
            ) : null
          }
        />
        {taken ? <p className="text-sm text-fg-muted">{t('program.dialog.code')}</p> : null}
      </div>
    </Dialog>
  );
}
