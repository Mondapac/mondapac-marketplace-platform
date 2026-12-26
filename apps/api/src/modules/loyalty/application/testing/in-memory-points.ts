import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { InviteSide, PointEntry, PointsAccount } from '../../domain/ledger';
import type { OrderPoints } from '../../domain/order-points';
import type { ProgramTerms } from '../../domain/program-terms';
import type { DuePart, OrderDecision, PointsRepository } from '../ports/points.repository';

const byDue = (a: DuePart, b: DuePart) =>
  Temporal.Instant.compare(a.checkAt, b.checkAt) || (a.sellerOrderId < b.sellerOrderId ? -1 : 1);

const takenBack = (part: OrderPoints | undefined) =>
  part !== undefined && part.reversed >= part.given;

/** {@link PointsRepository} of one Market in memory, for the use-case tests. */
export class InMemoryPoints implements PointsRepository {
  programs: ProgramTerms[] = [];
  readonly decisions = new Map<string, OrderDecision>();
  readonly accounts = new Map<string, PointsAccount>();
  readonly entries: PointEntry[] = [];
  readonly parts = new Map<string, OrderPoints>();

  programAt(_market: MarketContext, at: Temporal.Instant) {
    const begun = this.programs.filter(
      ({ effectiveFrom }) => Temporal.Instant.compare(effectiveFrom, at) <= 0,
    );
    return Promise.resolve(begun.at(-1) ?? null);
  }

  decide(_market: MarketContext, orderId: Id<'Order'>, decision: OrderDecision) {
    if (this.decisions.has(orderId)) return Promise.resolve(false);
    this.decisions.set(orderId, decision);
    return Promise.resolve(true);
  }

  lockAccount(
    _market: MarketContext,
    accountId: Id<'Account'>,
    create: { readonly at: Temporal.Instant } | null,
  ) {
    if (create !== null && !this.accounts.has(accountId)) {
      this.accounts.set(accountId, {
        accountId,
        pending: 0n,
        available: 0n,
        lastSeq: 0n,
        closedAt: null,
        activeAt: create.at,
        endsAt: null,
        ended: null,
      });
    }
    return Promise.resolve(this.accounts.get(accountId) ?? null);
  }

  findAccount(_market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.accounts.get(accountId) ?? null);
  }

  hasInvite(_market: MarketContext, referralId: Id<'Referral'>, side: InviteSide) {
    return Promise.resolve(
      this.entries.some(({ invite }) => invite?.referralId === referralId && invite.side === side),
    );
  }

  saveMovement(_market: MarketContext, account: PointsAccount, entries: readonly PointEntry[]) {
    this.accounts.set(account.accountId, account);
    this.entries.push(...entries);
    return Promise.resolve();
  }

  addParts(market: MarketContext, parts: readonly OrderPoints[]) {
    for (const part of parts) void this.savePart(market, part);
    return Promise.resolve();
  }

  holders(_market: MarketContext, after: Id<'Account'> | null, limit: number) {
    const ids = [...this.accounts.values()]
      .filter((one) => one.closedAt === null && (one.pending > 0n || one.available > 0n))
      .map(({ accountId }) => accountId)
      .filter((accountId) => after === null || accountId > after)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }

  mayEnd(
    _market: MarketContext,
    activeBefore: Temporal.Instant | null,
    after: Id<'Account'> | null,
    limit: number,
  ) {
    const found = [...this.accounts.values()]
      .filter(
        (one) =>
          one.closedAt === null &&
          (one.endsAt !== null ||
            (activeBefore !== null &&
              one.available > 0n &&
              one.pending === 0n &&
              Temporal.Instant.compare(one.activeAt, activeBefore) < 0)),
      )
      .filter(({ accountId }) => after === null || accountId > after)
      .sort((a, b) => (a.accountId < b.accountId ? -1 : 1));
    return Promise.resolve(found.slice(0, limit));
  }

  endedAmong(_market: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve(sellerOrderIds.filter((one) => takenBack(this.parts.get(one))));
  }

  partsOf(
    _market: MarketContext,
    accountId: Id<'Account'>,
    { orderId, month }: { readonly orderId: Id<'Order'> | null; readonly month: string | null },
  ) {
    return Promise.resolve(
      [...this.parts.values()].filter(
        (part) =>
          part.accountId === accountId &&
          (part.orderId === orderId || (month !== null && part.shop?.month === month)),
      ),
    );
  }

  findPart(_market: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.parts.get(sellerOrderId) ?? null);
  }

  dueParts(_market: MarketContext, now: Temporal.Instant, after: DuePart | null, limit: number) {
    const due = [...this.parts.values()]
      .flatMap(({ sellerOrderId, checkAt }) =>
        checkAt === null ? [] : [{ sellerOrderId, checkAt }],
      )
      .filter(({ checkAt }) => Temporal.Instant.compare(checkAt, now) <= 0)
      .filter((part) => after === null || byDue(part, after) > 0)
      .sort(byDue);
    return Promise.resolve(due.slice(0, limit));
  }

  finalAmong(_market: MarketContext, ids: readonly Id<'SellerOrder'>[]) {
    return Promise.resolve([...new Set(ids)].filter((id) => this.parts.get(id)?.state === 'FINAL'));
  }

  undecidedAmong(_market: MarketContext, ids: readonly Id<'Order'>[]) {
    return Promise.resolve(ids.filter((id) => !this.decisions.has(id)));
  }

  savePart(_market: MarketContext, part: OrderPoints) {
    this.parts.set(part.sellerOrderId, part);
    return Promise.resolve();
  }

  endWaitingParts(market: MarketContext, accountId: Id<'Account'>, now: Temporal.Instant) {
    const waiting = [...this.parts.values()].filter(
      (part) => part.accountId === accountId && part.state === 'WAITING',
    );
    for (const part of waiting) {
      void this.savePart(market, { ...part, state: 'ENDED', checkAt: null, settledAt: now });
    }
    return Promise.resolve(waiting.length);
  }
}
