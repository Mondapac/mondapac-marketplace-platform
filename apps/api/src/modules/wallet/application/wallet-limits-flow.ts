import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import {
  limitsInForce,
  type LimitDecision,
  type LimitDependencies,
} from '../../../platform/dated-limits';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import {
  WALLET_LIMIT_APPROVE_STEP_UP,
  WALLET_LIMIT_CANCEL_STEP_UP,
  WALLET_LIMIT_CHANGE_STEP_UP,
} from '../contracts/step-up';
import { WalletLimitApproved, WalletLimitCancelled, WalletLimitRequested } from '../domain/audit';
import { WalletLimitChanged } from '../domain/events';
import {
  WALLET_LIMIT_DEFINITIONS,
  type WalletLimitNews,
  type WalletLimitSetting,
} from '../domain/wallet-limits';
import type { WalletLimitRepository } from './ports/wallet-limit.repository';
import type { WalletLimits, WalletLimitsReader, WalletPolicy } from './ports/wallet-policy';
import type { WalletDependencies } from './wallet-dependencies';

// The wallet's numbers as admin settings (commission, payouts and money settings, PR 6): the shared
// flow of dated limits over the wallet's own table, with its audit rows and the news for the admins.

export type WalletLimitDependencies = LimitDependencies<WalletLimitSetting>;

/** The number of the Market file for each setting. */
const startingAmount = (limits: WalletLimits): Readonly<Record<WalletLimitSetting, bigint>> => ({
  'balance-cap': limits.balanceCapMinor,
  'promo-expiry-months': BigInt(limits.promoExpiryMonths),
  'admin-issue-cap': limits.adminIssueCapMinor,
  'admin-daily-cap': limits.adminDailyCapMinor,
  'request-expiry-days': BigInt(limits.adminRequestExpiryDays),
  'expiring-soon-days': BigInt(limits.expiringSoonDays),
  'spend-confirm-above': limits.spendConfirmAboveMinor,
});

const fileAmountOf =
  (policy: Pick<WalletPolicy, 'startingLimits'>) =>
  (market: MarketContext, setting: WalletLimitSetting): bigint | null => {
    const starting = policy.startingLimits(market);
    return starting === null ? null : startingAmount(starting)[setting];
  };

/** {@link WalletLimitsReader} over the stored changes and the Market file. */
export const storedWalletLimits = (
  repository: Pick<
    WalletLimitRepository,
    keyof LimitDependencies<WalletLimitSetting>['repository']
  >,
  policy: Pick<WalletPolicy, 'startingLimits'>,
): WalletLimitsReader => ({
  async inForceAt(market, at) {
    const amounts = await limitsInForce(
      { repository, definitions: WALLET_LIMIT_DEFINITIONS, fileAmount: fileAmountOf(policy) },
      market,
      at,
    );
    const amountOf = (setting: WalletLimitSetting): bigint => {
      const amount = amounts.get(setting);
      if (amount === undefined) throw new Error('wallet: the Market has no wallet settings');
      return amount;
    };
    return {
      balanceCapMinor: amountOf('balance-cap'),
      promoExpiryMonths: Number(amountOf('promo-expiry-months')),
      adminIssueCapMinor: amountOf('admin-issue-cap'),
      adminDailyCapMinor: amountOf('admin-daily-cap'),
      adminRequestExpiryDays: Number(amountOf('request-expiry-days')),
      expiringSoonDays: Number(amountOf('expiring-soon-days')),
      spendConfirmAboveMinor: amountOf('spend-confirm-above'),
    };
  },
});

/** The place of each piece of news in the life of one change (the version of its aggregate). */
const NEWS_VERSION: Readonly<Record<WalletLimitNews, number>> = {
  waiting: 1,
  changed: 1,
  scheduled: 2,
  cancelled: 3,
  started: 4,
};

const publish = (
  outbox: OutboxWriter,
  context: CallContext,
  news: WalletLimitNews,
  change: { readonly id: Id<'LimitVersion'>; readonly setting: WalletLimitSetting },
  occurredAt: Temporal.Instant,
): Promise<void> =>
  outbox.append(context, [
    WalletLimitChanged.record({
      aggregateId: change.id,
      aggregateVersion: NEWS_VERSION[news],
      occurredAt,
      payload: { setting: change.setting, news },
    }),
  ]);

/** The audit row of a decision (which also writes its security event) and the news for the admins. */
async function record(
  { audit, outbox }: { readonly audit: AuditWriter; readonly outbox: OutboxWriter },
  context: CallContext,
  { kind, version, inForce, stepUp }: LimitDecision<WalletLimitSetting>,
): Promise<void> {
  const { id, setting, amount, startsAt, requestedBy, needsApproval } = version;
  const before = { setting, amount: Number(inForce) };
  const proof = {
    stepUpSessionId: stepUp.sessionId,
    stepUpVerifiedAt: stepUp.verifiedAt,
  };
  const after = { amount: Number(amount), startsAt, ...proof };
  switch (kind) {
    case 'requested': {
      await audit.record(
        context,
        WalletLimitRequested.entry(id, {
          before,
          after: { ...after, reasonGiven: true, needsApproval },
        }),
      );
      const atOnce = startsAt !== null && startsAt.equals(version.requestedAt);
      const news = needsApproval ? 'waiting' : atOnce ? 'changed' : 'scheduled';
      return publish(outbox, context, news, version, version.requestedAt);
    }
    case 'approved':
      await audit.record(
        context,
        WalletLimitApproved.entry(id, { before, after: { ...after, requestedBy } }),
      );
      return publish(outbox, context, 'scheduled', version, version.approvedAt!);
    case 'cancelled':
      await audit.record(
        context,
        WalletLimitCancelled.entry(id, {
          before: { setting, amount: Number(amount), startsAt },
          after: { amount: Number(inForce), reasonGiven: true, ...proof },
        }),
      );
      return publish(outbox, context, 'cancelled', version, version.cancelledAt!);
  }
}

/** What the shared flow needs, from the wallet's ports and identity's names and settled admins. */
export const walletLimitDependencies = (
  deps: Pick<
    WalletDependencies,
    'unitOfWork' | 'clock' | 'ids' | 'stepUp' | 'policy' | 'audit' | 'outbox'
  > &
    Pick<WalletLimitDependencies, 'repository' | 'namesOf' | 'settledAdmins'>,
): WalletLimitDependencies => ({
  unitOfWork: deps.unitOfWork,
  clock: deps.clock,
  ids: deps.ids,
  stepUp: deps.stepUp,
  repository: deps.repository,
  definitions: WALLET_LIMIT_DEFINITIONS,
  fileAmount: fileAmountOf(deps.policy),
  currency: (market) => {
    const settings = deps.policy.settings(market);
    if (settings === null) throw new Error('wallet: the Market has no wallet settings');
    return settings.currency;
  },
  stepUpActions: {
    change: WALLET_LIMIT_CHANGE_STEP_UP,
    approve: WALLET_LIMIT_APPROVE_STEP_UP,
    cancel: WALLET_LIMIT_CANCEL_STEP_UP,
  },
  record: (context, decision) => record(deps, context, decision),
  namesOf: deps.namesOf,
  settledAdmins: deps.settledAdmins,
});

export interface AnnounceDependencies extends Pick<
  WalletDependencies,
  'unitOfWork' | 'clock' | 'outbox'
> {
  readonly repository: Pick<WalletLimitRepository, 'unannounced' | 'announce'>;
}

/** Tells the admins, once each, of the changes whose wait ended. Answers how many. */
export function announceStartedLimits(
  deps: AnnounceDependencies,
  context: CallContext,
): Promise<Result<number, never>> {
  const { market } = context;
  return deps.unitOfWork.run<number, never>(market, async () => {
    const now = deps.clock.now();
    let announced = 0;
    for (const change of await deps.repository.unannounced(market, now)) {
      if (!(await deps.repository.announce(market, change.id, now))) continue;
      await publish(deps.outbox, context, 'started', change, now);
      announced += 1;
    }
    return ok(announced);
  });
}
