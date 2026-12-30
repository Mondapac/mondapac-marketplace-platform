import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  AdminCreditDecision,
  AdminCreditRecord,
  AdminCreditRepository,
  NewAdminCredit,
} from '../../src/modules/wallet/application/ports/admin-credit.repository';
import { COUNTED_STATUSES } from '../../src/modules/wallet/domain/admin-credit';
import type {
  CreditSettlementRepository,
  SettlementDecision,
  SettlementRequestRecord,
  TakeBackSource,
} from '../../src/modules/wallet/application/ports/credit-settlement.repository';
import {
  COUNTED_SETTLEMENT_STATUSES,
  paymentReferenceKey,
} from '../../src/modules/wallet/domain/credit-settlement';
import type {
  MarketSettingRecord,
  MarketSettingRepository,
} from '../../src/modules/wallet/application/ports/market-setting.repository';
import type {
  BalanceRecord,
  DueHold,
  DueLot,
  HistoryPage,
  HistoryRow,
  HoldRecord,
  InternalAccountKind,
  JournalRecord,
  NewJournal,
  NewLot,
  JournalCheckPage,
  ReconcileMismatch,
  WalletAccountRecord,
  WalletRepository,
} from '../../src/modules/wallet/application/ports/wallet.repository';
import type { CapturedTake, GiveBack, Lot, Take } from '../../src/modules/wallet/domain/lots';

/**
 * The wallet ledger in memory, with the same rules the tables enforce: a journal must balance, a
 * key is used once, a lot only decreases except for a settled hold, nothing is ever deleted.
 */
export class MemoryWallet implements WalletRepository {
  readonly accounts = new Map<
    string,
    WalletAccountRecord & { customer: string | null; kind: string }
  >();
  readonly balances = new Map<string, BalanceRecord>();
  readonly journals: NewJournal[] = [];
  readonly lots = new Map<
    string,
    Lot & { wallet: Id<'WalletAccount'>; original: bigint; journalId: string }
  >();
  readonly holds = new Map<
    string,
    HoldRecord & { lots: Take[]; resolvedAt: Temporal.Instant | null }
  >();
  readonly returns: (GiveBack & { journalId: string; holdId: string })[] = [];
  readonly locks: string[] = [];

  findWallet(_m: MarketContext, customer: Id<'Account'>) {
    const found = [...this.accounts.values()].find((a) => a.customer === customer);
    return Promise.resolve(
      found === undefined ? null : { id: found.id, status: found.status, currency: found.currency },
    );
  }
  async ensureWallet(
    m: MarketContext,
    input: {
      newAccountId: Id<'WalletAccount'>;
      customerAccountId: Id<'Account'>;
      currency: string;
      now: Temporal.Instant;
    },
  ) {
    if ((await this.findWallet(m, input.customerAccountId)) === null) {
      this.accounts.set(input.newAccountId, {
        id: input.newAccountId,
        status: 'active',
        currency: input.currency,
        customer: input.customerAccountId,
        kind: 'credit_liability',
      });
      this.balances.set(input.newAccountId, {
        walletAccountId: input.newAccountId,
        availableMinor: 0n,
        heldMinor: 0n,
      });
    }
    return (await this.findWallet(m, input.customerAccountId))!;
  }
  ensureInternalAccounts(
    _m: MarketContext,
    kinds: readonly InternalAccountKind[],
    input: { newId: () => Id<'WalletAccount'>; currency: string },
  ) {
    const out = new Map<InternalAccountKind, Id<'WalletAccount'>>();
    for (const kind of kinds) {
      let found = [...this.accounts.values()].find((a) => a.kind === kind);
      if (found === undefined) {
        const id = input.newId();
        found = { id, status: 'active', currency: input.currency, customer: null, kind };
        this.accounts.set(id, found);
      }
      out.set(kind, found.id);
    }
    return Promise.resolve(out);
  }
  lockBalance(_m: MarketContext, id: Id<'WalletAccount'>) {
    this.locks.push(id);
    return Promise.resolve({ ...this.balances.get(id)! });
  }
  readBalance(_m: MarketContext, id: Id<'WalletAccount'>) {
    const b = this.balances.get(id);
    return Promise.resolve({
      availableMinor: b?.availableMinor ?? 0n,
      heldMinor: b?.heldMinor ?? 0n,
    });
  }
  availableOf(_m: MarketContext, customers: readonly Id<'Account'>[]) {
    return Promise.resolve(
      new Map(
        [...this.accounts.values()].flatMap(({ id, customer }) =>
          customer !== null && customers.includes(customer as Id<'Account'>)
            ? [[customer, this.balances.get(id)?.availableMinor ?? 0n] as const]
            : [],
        ),
      ),
    );
  }
  customersWithCredit(_m: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.accounts.values()]
        .flatMap(({ id, customer }) =>
          customer !== null && (this.balances.get(id)?.availableMinor ?? 0n) > 0n
            ? [customer as Id<'Account'>]
            : [],
        )
        .slice(0, limit),
    );
  }
  saveBalance(_m: MarketContext, balance: BalanceRecord) {
    if (balance.availableMinor < 0n || balance.heldMinor < 0n) throw new Error('CHECK balances');
    this.balances.set(balance.walletAccountId, { ...balance });
    return Promise.resolve();
  }
  findJournal(_m: MarketContext, key: string) {
    const found = this.journals.find((j) => j.idempotencyKey === key);
    return Promise.resolve(
      found === undefined
        ? null
        : ({
            id: found.id,
            fingerprint: found.fingerprint,
            result: found.result,
          } satisfies JournalRecord),
    );
  }
  hasJournals() {
    return Promise.resolve(this.journals.length > 0);
  }
  appendJournal(_m: MarketContext, journal: NewJournal) {
    const sum = journal.postings.reduce((total, p) => total + p.amountMinor, 0n);
    if (journal.postings.length < 2 || sum !== 0n) throw new Error('unbalanced journal');
    if (this.journals.some((j) => j.idempotencyKey === journal.idempotencyKey)) {
      throw new Error('duplicate idempotency key');
    }
    this.journals.push(journal);
    return Promise.resolve();
  }
  createLot(_m: MarketContext, lot: NewLot) {
    this.lots.set(lot.id, {
      id: lot.id,
      source: lot.source,
      remaining: lot.amountMinor,
      expiresAt: lot.expiresAt,
      createdAt: lot.createdAt,
      wallet: lot.walletAccountId,
      original: lot.amountMinor,
      journalId: lot.journalId,
    });
    return Promise.resolve();
  }
  lotsWithCredit(_m: MarketContext, wallet: Id<'WalletAccount'>) {
    return Promise.resolve(
      [...this.lots.values()].filter((l) => l.wallet === wallet && l.remaining > 0n),
    );
  }
  findLot(_m: MarketContext, id: Id<'WalletLot'>) {
    return Promise.resolve(this.lots.get(id) ?? null);
  }
  findLotOfJournal(_m: MarketContext, journalId: Id<'WalletJournal'>) {
    const found = [...this.lots.values()].find((lot) => lot.journalId === journalId);
    return Promise.resolve(
      found === undefined ? null : { lotId: found.id, walletAccountId: found.wallet },
    );
  }
  async findPromotionGrant(m: MarketContext, journalId: Id<'WalletJournal'>) {
    const journal = this.journals.find((one) => one.id === journalId);
    const found = await this.findLotOfJournal(m, journalId);
    if (
      found === null ||
      journal?.kind !== 'grant-promo' ||
      journal.actor.kind !== 'system' ||
      journal.reasonCode !== 'promotion'
    ) {
      return null;
    }
    return {
      journalId,
      customerAccountId: this.accounts.get(found.walletAccountId)!.customer as Id<'Account'>,
      currency: journal.currency,
      amountMinor: this.lots.get(found.lotId)!.original,
    };
  }
  findLotWallet(_m: MarketContext, id: Id<'WalletLot'>) {
    return Promise.resolve(this.lots.get(id)?.wallet ?? null);
  }
  setLotRemaining(_m: MarketContext, id: Id<'WalletLot'>, remaining: bigint) {
    const lot = this.lots.get(id)!;
    if (remaining > lot.remaining) {
      const settled = [...this.holds.values()].some(
        (h) => h.status !== 'held' && h.status !== 'captured' && h.lots.some((t) => t.lotId === id),
      );
      const returned = this.returns.some((r) => r.lotId === id && !r.expired);
      if (!(settled || returned) || remaining > lot.original)
        throw new Error('lot guard: only decreases');
    }
    this.lots.set(id, { ...lot, remaining });
    return Promise.resolve();
  }
  findHold(_m: MarketContext, orderId: Id<'Order'>, wallet?: Id<'WalletAccount'>) {
    const found = [...this.holds.values()].find(
      (h) => h.orderId === orderId && (wallet === undefined || h.walletAccountId === wallet),
    );
    return Promise.resolve(found ?? null);
  }
  findHoldById(_m: MarketContext, id: Id<'WalletHold'>) {
    return Promise.resolve(this.holds.get(id) ?? null);
  }
  createHold(_m: MarketContext, hold: HoldRecord, takes: readonly Take[]) {
    this.holds.set(hold.id, { ...hold, lots: [...takes], resolvedAt: null });
    return Promise.resolve();
  }
  holdLots(_m: MarketContext, id: Id<'WalletHold'>) {
    return Promise.resolve([...this.holds.get(id)!.lots]);
  }
  capturedTakes(_m: MarketContext, id: Id<'WalletHold'>) {
    return Promise.resolve(
      this.holds.get(id)!.lots.map((take): CapturedTake => ({
        lot: this.lots.get(take.lotId)!,
        taken: take.amount,
        returned: this.returns
          .filter((r) => r.holdId === id && r.lotId === take.lotId)
          .reduce((sum, r) => sum + r.amount, 0n),
      })),
    );
  }
  addReturns(
    _m: MarketContext,
    journalId: Id<'WalletJournal'>,
    holdId: Id<'WalletHold'>,
    parts: readonly GiveBack[],
  ) {
    this.returns.push(...parts.map((part) => ({ ...part, journalId, holdId })));
    return Promise.resolve();
  }
  settleHold(
    _m: MarketContext,
    id: Id<'WalletHold'>,
    status: HoldRecord['status'],
    now: Temporal.Instant,
  ) {
    const hold = this.holds.get(id)!;
    if (hold.status !== 'held') throw new Error('hold guard');
    this.holds.set(id, { ...hold, status, resolvedAt: now });
    return Promise.resolve();
  }
  history(_m: MarketContext, wallet: Id<'WalletAccount'>, page: HistoryPage) {
    const rows = this.journals
      .filter((j) => j.walletAccountId === wallet)
      .map((j): HistoryRow => ({
        journalId: j.id,
        kind: j.kind,
        amountMinor: j.postings.find((p) => p.accountId === wallet)?.amountMinor ?? 0n,
        reasonCode: j.reasonCode,
        orderId: j.orderId,
        createdAt: j.createdAt,
      }))
      .reverse();
    return Promise.resolve(rows.slice(0, page.limit));
  }
  expiringLots(
    _m: MarketContext,
    wallet: Id<'WalletAccount'>,
    before: Temporal.Instant,
    after: Temporal.Instant,
    limit: number,
  ) {
    return Promise.resolve(
      [...this.lots.values()]
        .filter(
          (l) =>
            l.wallet === wallet &&
            l.source === 'promo' &&
            l.remaining > 0n &&
            l.expiresAt !== null &&
            l.expiresAt.epochMilliseconds > after.epochMilliseconds &&
            l.expiresAt.epochMilliseconds <= before.epochMilliseconds,
        )
        .slice(0, limit),
    );
  }
  dueLots(_m: MarketContext, now: Temporal.Instant, limit: number): Promise<readonly DueLot[]> {
    return Promise.resolve(
      [...this.lots.values()]
        .filter(
          (l) =>
            l.source === 'promo' &&
            l.remaining > 0n &&
            l.expiresAt !== null &&
            l.expiresAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map((l) => ({ lotId: l.id, walletAccountId: l.wallet })),
    );
  }
  balanceMismatches(_m: MarketContext, limit: number): Promise<readonly ReconcileMismatch[]> {
    const out: ReconcileMismatch[] = [];
    const posted = new Map<string, bigint>();
    for (const journal of this.journals) {
      for (const leg of journal.postings) {
        posted.set(leg.accountId, (posted.get(leg.accountId) ?? 0n) + leg.amountMinor);
      }
    }
    const heldOf = (wallet: string) =>
      [...this.holds.values()]
        .filter((h) => h.status === 'held' && h.walletAccountId === wallet)
        .reduce((sum, h) => sum + h.amountMinor, 0n);
    for (const account of this.accounts.values()) {
      if (account.kind !== 'credit_liability') continue;
      const balance = this.balances.get(account.id);
      const available = balance?.availableMinor ?? 0n;
      const lotted = [...this.lots.values()]
        .filter((l) => l.wallet === account.id)
        .reduce((sum, l) => sum + l.remaining, 0n);
      const checks: [ReconcileMismatch['check'], bigint, bigint][] = [
        ['postings-vs-available', available, posted.get(account.id) ?? 0n],
        ['lots-vs-available', available, lotted],
        ['held-holds-vs-held', balance?.heldMinor ?? 0n, heldOf(account.id)],
      ];
      for (const [check, expected, actual] of checks) {
        if (expected !== actual) out.push({ check, subject: account.id, expected, actual });
      }
    }
    return Promise.resolve(out.slice(0, limit));
  }
  unbalancedJournals(
    _m: MarketContext,
    after: Id<'WalletJournal'> | null,
    page: number,
    limit: number,
  ): Promise<JournalCheckPage> {
    const read = [...this.journals]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .filter((journal) => after === null || journal.id > after)
      .slice(0, page);
    const mismatches = read.flatMap((journal): ReconcileMismatch[] => {
      const actual = journal.postings.reduce((sum, leg) => sum + leg.amountMinor, 0n);
      return actual === 0n && journal.postings.length > 0
        ? []
        : [{ check: 'journal-unbalanced', subject: journal.id, expected: 0n, actual }];
    });
    return Promise.resolve({
      last: read.at(-1)?.id ?? null,
      read: read.length,
      mismatches: mismatches.slice(0, limit),
    });
  }
  dueHolds(_m: MarketContext, now: Temporal.Instant, limit: number): Promise<readonly DueHold[]> {
    return Promise.resolve(
      [...this.holds.values()]
        .filter(
          (h) => h.status === 'held' && h.expiresAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map((h) => ({ holdId: h.id, walletAccountId: h.walletAccountId })),
    );
  }
}

export class MemoryMarketSetting implements MarketSettingRepository {
  record: MarketSettingRecord | null = null;
  saves = 0;
  find() {
    return Promise.resolve(this.record);
  }
  findForUpdate() {
    return Promise.resolve(this.record);
  }
  save(_m: MarketContext, record: MarketSettingRecord) {
    this.saves += 1;
    this.record = record;
    return Promise.resolve();
  }
}

/**
 * The admin credit requests in memory, with the table's rules: a key once, a request decided once
 * from pending, never by the admin who asked, nothing deleted.
 */
export class MemoryAdminCredits implements AdminCreditRepository {
  readonly rows = new Map<string, AdminCreditRecord>();
  readonly dayLocks: string[] = [];

  lockDay(_m: MarketContext, admin: Id<'Account'>, localDay: string) {
    this.dayLocks.push(`${admin}|${localDay}`);
    return Promise.resolve();
  }
  countedOnDay(_m: MarketContext, admin: Id<'Account'>, localDay: string) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.requestedBy === admin &&
            r.localDay === localDay &&
            COUNTED_STATUSES.includes(r.status),
        )
        .reduce((sum, r) => sum + r.amountMinor, 0n),
    );
  }
  findByKey(_m: MarketContext, key: string) {
    return Promise.resolve([...this.rows.values()].find((r) => r.idempotencyKey === key) ?? null);
  }
  find(_m: MarketContext, id: Id<'WalletCreditRequest'>) {
    return Promise.resolve(this.rows.get(id) ?? null);
  }
  findForUpdate(m: MarketContext, id: Id<'WalletCreditRequest'>) {
    return this.find(m, id);
  }
  create(_m: MarketContext, record: NewAdminCredit) {
    if ([...this.rows.values()].some((r) => r.idempotencyKey === record.idempotencyKey)) {
      throw new Error('duplicate idempotency key');
    }
    this.rows.set(record.id, { ...record, decidedBy: null, decidedAt: null, decisionReason: null });
    return Promise.resolve();
  }
  decide(_m: MarketContext, id: Id<'WalletCreditRequest'>, decision: AdminCreditDecision) {
    const row = this.rows.get(id);
    if (row === undefined || row.status !== 'pending') return Promise.resolve(false);
    if (decision.decidedBy !== null && decision.decidedBy === row.requestedBy) {
      throw new Error('CHECK maker_checker');
    }
    this.rows.set(id, {
      ...row,
      status: decision.status,
      decidedBy: decision.decidedBy,
      decidedAt: decision.decidedAt,
      decisionReason: decision.decisionReason,
      journalId: decision.journalId,
    });
    return Promise.resolve(true);
  }
  duePending(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.status === 'pending' &&
            r.expiresAt !== null &&
            r.expiresAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map((r) => r.id),
    );
  }
}

type DirectoryEntry = {
  readonly marketId: string;
  readonly population: 'customer' | 'seller' | 'admin';
  status: 'active' | 'disabled';
};

/**
 * identity's `customerAccountOf` in memory (review S1): an active customer account of the
 * context's Market answers its id; anything else answers null. `failWith` makes the next calls
 * answer `access.unavailable` or throw, to show the wallet fails closed.
 */
export class FakeCustomerDirectory {
  readonly accounts = new Map<string, DirectoryEntry>();
  readonly asked: string[] = [];
  failWith: 'unavailable' | 'denied' | 'throw' | null = null;

  add(
    accountId: Id<'Account'>,
    marketId: string,
    population: DirectoryEntry['population'] = 'customer',
    status: DirectoryEntry['status'] = 'active',
  ): void {
    this.accounts.set(accountId, { marketId, population, status });
  }

  customerAccountOf(
    context: { readonly market: MarketContext },
    accountId: Id<'Account'>,
  ): Promise<
    | { readonly ok: true; readonly value: { readonly accountId: Id<'Account'> } | null }
    | {
        readonly ok: false;
        readonly error: { readonly code: 'access.denied' | 'access.unavailable' };
      }
  > {
    this.asked.push(accountId);
    if (this.failWith === 'throw') return Promise.reject(new Error('identity down'));
    if (this.failWith !== null) {
      const code = this.failWith === 'denied' ? 'access.denied' : 'access.unavailable';
      return Promise.resolve({ ok: false, error: { code } });
    }
    const entry = this.accounts.get(accountId);
    const usable =
      entry !== undefined &&
      entry.marketId === context.market.marketId &&
      entry.population === 'customer' &&
      entry.status === 'active';
    return Promise.resolve({ ok: true, value: usable ? { accountId } : null });
  }
}

/**
 * `wallet.credit_settlement_requests` and `wallet.credit_settlements` in memory: a key and a
 * payment are used once, a wallet has one pending request, a pending request is decided once.
 */
export class MemoryCreditSettlements implements CreditSettlementRepository {
  readonly requests: SettlementRequestRecord[] = [];
  readonly settled: (SettlementRequestRecord & { readonly settledAt: Temporal.Instant })[] = [];

  #standing() {
    return this.requests.filter((row) => COUNTED_SETTLEMENT_STATUSES.includes(row.status));
  }
  #at(id: string) {
    return this.requests.findIndex((row) => row.id === id);
  }

  findByKey(_m: MarketContext, key: string) {
    return Promise.resolve(this.requests.find((row) => row.idempotencyKey === key) ?? null);
  }
  find(_m: MarketContext, id: Id<'WalletCreditSettlement'>) {
    return Promise.resolve(this.requests[this.#at(id)] ?? null);
  }
  findForUpdate(m: MarketContext, id: Id<'WalletCreditSettlement'>) {
    return this.find(m, id);
  }
  hasPending(_m: MarketContext, walletAccountId: Id<'WalletAccount'>) {
    return Promise.resolve(
      this.requests.some(
        (row) => row.walletAccountId === walletAccountId && row.status === 'pending',
      ),
    );
  }
  paymentReferenceUsed(_m: MarketContext, reference: string) {
    return Promise.resolve(
      this.#standing().some(
        (row) =>
          row.paymentReference !== null &&
          paymentReferenceKey(row.paymentReference) === paymentReferenceKey(reference),
      ),
    );
  }
  countedOnDay(_m: MarketContext, admin: Id<'Account'>, localDay: string) {
    return Promise.resolve(
      this.#standing()
        .filter((row) => row.requestedBy === admin && row.localDay === localDay)
        .reduce((sum, row) => sum + row.promoMinor + row.refundMinor, 0n),
    );
  }
  async create(m: MarketContext, request: SettlementRequestRecord) {
    if (
      this.requests.some((row) => row.idempotencyKey === request.idempotencyKey) ||
      (await this.hasPending(m, request.walletAccountId)) ||
      (request.paymentReference !== null &&
        (await this.paymentReferenceUsed(m, request.paymentReference)))
    ) {
      throw new Error('duplicate settlement request');
    }
    this.requests.push(request);
  }
  takenBack(_m: MarketContext, source: TakeBackSource) {
    return Promise.resolve(
      this.requests
        .filter(
          (row) =>
            row.creditRequestId === source.creditRequestId &&
            row.grantJournalId === source.grantJournalId &&
            ['settled', 'approved'].includes(row.status),
        )
        .reduce((total, row) => total + row.promoMinor, 0n),
    );
  }
  decide(_m: MarketContext, id: Id<'WalletCreditSettlement'>, decision: SettlementDecision) {
    const index = this.#at(id);
    const row = this.requests[index];
    if (row === undefined || row.status !== 'pending') return Promise.resolve(false);
    this.requests[index] = { ...row, ...decision };
    return Promise.resolve(true);
  }
  waiting(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.requests
        .filter((row) => row.status === 'pending' && !this.#due(row, now))
        .slice(0, limit),
    );
  }
  duePending(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.requests
        .filter((row) => row.status === 'pending' && this.#due(row, now))
        .slice(0, limit)
        .map((row) => row.id),
    );
  }
  #due(row: SettlementRequestRecord, now: Temporal.Instant) {
    return row.expiresAt !== null && row.expiresAt.epochNanoseconds <= now.epochNanoseconds;
  }
  addSettled(_m: MarketContext, request: SettlementRequestRecord, settledAt: Temporal.Instant) {
    this.settled.push({ ...request, settledAt });
    return Promise.resolve();
  }
  findSettled(_m: MarketContext, id: Id<'WalletCreditSettlement'>) {
    return Promise.resolve(this.settled.find((row) => row.id === id) ?? null);
  }
  lastSettledAt(_m: MarketContext, customer: Id<'Account'>) {
    const rows = this.settled.filter((row) => row.customerAccountId === customer);
    return Promise.resolve(rows[rows.length - 1]?.settledAt ?? null);
  }
}
