import { createHash } from 'node:crypto';
import { ok } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  RegisterCheckLogEntry,
  RegisterCheckRepository,
  RegisterCheckWrite,
} from '../../src/modules/sellers/application/ports/register-check.repository';
import type {
  RegisterLookupPolicy,
  RegisterLookupSettings,
} from '../../src/modules/sellers/application/ports/register-lookup-policy';
import type { RegisterNameHasher } from '../../src/modules/sellers/application/ports/register-name-hasher';
import type { ReplacedTaxPeriod } from '../../src/modules/sellers/application/ports/tax-registration.store';
import type { TaxProfileRepository } from '../../src/modules/sellers/application/ports/tax-profile.repository';
import type {
  IdentifierIndexKey,
  IdentifierRules,
} from '../../src/modules/sellers/domain/business-identifier';
import {
  registerCheckAfter,
  type RegisterCheck,
} from '../../src/modules/sellers/domain/register-check';
import { SellerTaxProfile } from '../../src/modules/sellers/domain/tax-registration';
import type { Snapshottable } from './sellers-submit-fakes';

// In-memory stand-ins of the slice 4a ports for suites without a database (sellers design 7.7).
// The PostgreSQL behaviour is covered by test/db/sellers-register-checks.db-spec.ts.

const keyOf = (market: MarketContext, sellerId: string, index: IdentifierIndexKey): string =>
  `${market.marketId}|${sellerId}|${Buffer.from(index).toString('hex')}`;

/** Results per (Market, seller, value); the sticky rule is the domain's `registerCheckAfter`. */
export class InMemoryRegisterChecks implements RegisterCheckRepository {
  readonly rows = new Map<string, RegisterCheck>();
  /** When set, every call rejects: a store that is down. */
  failing = false;

  find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
  ): Promise<RegisterCheck | null> {
    if (this.failing) return Promise.reject(new Error('register check store down'));
    return Promise.resolve(this.rows.get(keyOf(market, sellerId, index)) ?? null);
  }

  record(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    write: RegisterCheckWrite,
  ): Promise<RegisterCheck> {
    if (this.failing) return Promise.reject(new Error('register check store down'));
    const key = keyOf(market, sellerId, index);
    const next = registerCheckAfter(
      this.rows.get(key) ?? null,
      write.outcome,
      write.mismatches,
      write.checkedAt,
      write.checkedBy,
      write.comparedFileVersion,
      write.tax,
    );
    const stored = { ...next, shownNameHash: write.shownNameHash ?? null };
    this.rows.set(key, stored);
    return Promise.resolve(stored);
  }

  forgetShownNames(market: MarketContext, sellerId: Id<'Seller'>): Promise<void> {
    for (const [key, row] of this.rows) {
      if (key.startsWith(`${market.marketId}|${sellerId}|`)) {
        this.rows.set(key, { ...row, shownNameHash: null });
      }
    }
    return Promise.resolve();
  }

  /** Every answer in the order it came, as the insert-only log keeps it. */
  readonly answers: { readonly seller: string; readonly entry: RegisterCheckLogEntry }[] = [];

  log(market: MarketContext, sellerId: Id<'Seller'>, entry: RegisterCheckLogEntry): Promise<void> {
    if (this.failing) return Promise.reject(new Error('register check store down'));
    this.answers.push({ seller: keyOf(market, sellerId, entry.index), entry });
    return Promise.resolve();
  }

  latestLog(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    index: IdentifierIndexKey,
    limit: number,
  ): Promise<readonly RegisterCheckLogEntry[]> {
    const key = keyOf(market, sellerId, index);
    const own = this.answers.filter(({ seller }) => seller === key).map(({ entry }) => entry);
    return Promise.resolve(own.reverse().slice(0, limit));
  }

  /** For a transactional fake unit of work: puts the rows back as they are now. */
  snapshot(): () => void {
    const copy = new Map(this.rows);
    const logged = this.answers.length;
    return () => {
      this.answers.length = logged;
      this.rows.clear();
      for (const [key, value] of copy) this.rows.set(key, value);
    };
  }

  /** The rows of one Market (a test asserting that nothing was written reads this). */
  count(market: MarketContext): number {
    return [...this.rows.keys()].filter((key) => key.startsWith(`${market.marketId}|`)).length;
  }
}

/** The register-lookup values per Market; a Market not listed has no register (`none`). */
export class FixedRegisterLookupPolicy implements RegisterLookupPolicy {
  readonly #byMarket = new Map<string, RegisterLookupSettings>();

  constructor(byMarket: Readonly<Record<string, RegisterLookupSettings>> = {}) {
    for (const [code, settings] of Object.entries(byMarket)) this.#byMarket.set(code, settings);
  }

  /** Gives a Market a register (`none` removes it); for suites that boot one application. */
  set(code: string, settings: RegisterLookupSettings): void {
    if (settings.kind === 'none') this.#byMarket.delete(code);
    else this.#byMarket.set(code, settings);
  }

  settingsOf(market: MarketContext): RegisterLookupSettings {
    return this.#byMarket.get(market.marketId) ?? { kind: 'none' };
  }
}

/**
 * Valid identifiers of a scheme whose last digit is one of `last`, in increasing order and never
 * repeated, so a test can have as many distinct numbers as it needs and choose the answer the
 * `fake` adapter gives by the last digit (0 not found, 1 cancelled, 2 unavailable, else active).
 */
export function validIdentifiers(
  rules: IdentifierRules,
  length: number,
  count: number,
  last: readonly string[],
  skip = 0,
): string[] {
  const found: string[] = [];
  let seen = 0;
  for (let n = 10 ** (length - 1) + 12345; found.length < count; n += 1) {
    const text = String(n).padStart(length, '0');
    if (!last.includes(text.slice(-1)) || !rules.validate(text).ok) continue;
    seen += 1;
    if (seen > skip) found.push(text);
  }
  return found;
}

/** The profile as a later unit reads it: its own instance, with no pending change. */
const asStored = (profile: SellerTaxProfile): SellerTaxProfile =>
  SellerTaxProfile.restore({
    sellerId: profile.sellerId,
    marketId: profile.marketId,
    version: profile.version,
    periods: profile.periods,
  });

/** Tax profiles by seller, with the version compare-and-set of the real store. */
export class InMemoryTaxProfiles implements TaxProfileRepository, Snapshottable {
  readonly profiles = new Map<string, SellerTaxProfile>();
  /** The corrected periods the profile no longer holds, oldest correction first. */
  readonly replaced = new Map<string, readonly ReplacedTaxPeriod[]>();

  findBySellerId(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerTaxProfile | null> {
    const stored = this.profiles.get(`${market.marketId}|${sellerId}`);
    return Promise.resolve(stored === undefined ? null : asStored(stored));
  }

  /** A profile with no period, as the creation of the seller file writes it. */
  addEmpty(market: MarketContext, sellerId: Id<'Seller'>): void {
    this.profiles.set(
      `${market.marketId}|${sellerId}`,
      SellerTaxProfile.restore({ sellerId, marketId: market.marketId, version: 1, periods: [] }),
    );
  }

  save(market: MarketContext, profile: SellerTaxProfile): Promise<boolean> {
    const key = `${market.marketId}|${profile.sellerId}`;
    if (this.profiles.get(key)?.version !== profile.persistedVersion) return Promise.resolve(false);
    const before = this.profiles.get(key)!.periods;
    const corrected = profile.changes.replaced.map(({ id, at, by }) => ({
      ...before.find((period) => period.id === id)!,
      replacedAt: at,
      replacedBy: by,
    }));
    this.replaced.set(key, [...(this.replaced.get(key) ?? []), ...corrected]);
    this.profiles.set(key, asStored(profile));
    return Promise.resolve(true);
  }

  snapshot() {
    const copy = new Map(this.profiles);
    const replaced = new Map(this.replaced);
    return () => {
      this.replaced.clear();
      for (const [key, value] of replaced) this.replaced.set(key, value);
      this.profiles.clear();
      for (const [key, value] of copy) this.profiles.set(key, value);
    };
  }
}

/** The keyed hash of a shown name: another one per seller, never the name. */
export class FakeRegisterNameHasher implements RegisterNameHasher {
  hash(market: MarketContext, sellerId: Id<'Seller'>, name: string) {
    const digest = createHash('sha256').update(`${market.marketId}|${sellerId}|${name}`).digest();
    return Promise.resolve(ok(Uint8Array.from(digest)));
  }
}

/** A content filter that blocks nothing. */
export const NOTHING_BLOCKED = { problems: () => [] };
