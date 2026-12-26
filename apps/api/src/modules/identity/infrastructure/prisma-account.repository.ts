import { escapeLikeTerm } from '../../../platform/text/like-escape';
import { err, ok, parseMarketId, POPULATIONS, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Population, Result } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import { StaleAggregateError } from '../../../platform/unit-of-work/errors';
import {
  AccountEmailTakenError,
  MAX_STAFF_TIED_ACCOUNTS,
  type StaffTiedCustomerAccount,
} from '../application/ports/account.repository';
import type {
  AccountAddRefused,
  AccountRepository,
  CustomerDirectoryRow,
  CustomerSummaryRow,
} from '../application/ports/account.repository';
import type { TeamMembersAsked } from '../contracts/identity.facade';
import { Account, type AccountState } from '../domain/account';
import {
  parseStorefrontPalette,
  parseStorefrontTextSize,
  type StorefrontAppearance,
} from '../domain/storefront-appearance';

/** Constraint names this repository turns into domain errors (data design 3.3, N1). */
const EMAIL_TAKEN = 'accounts_market_id_population_email_normalized_key';
const VALIDATION_CHECKS = new Set([
  'accounts_display_name_check',
  'accounts_display_name_required_check',
  'accounts_email_check',
  'accounts_email_normalized_check',
  'password_credentials_password_hash_check',
]);

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
const toOptionalInstant = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : toInstant(date);

/**
 * The kept storefront look of a row, or null when neither part was chosen. A value the domain
 * does not know (a look removed from the storefront) reads as no choice.
 */
function appearanceOf(row: {
  readonly storefrontPalette: string | null;
  readonly storefrontTextSize: string | null;
}): StorefrontAppearance | null {
  const palette = parseStorefrontPalette(row.storefrontPalette);
  const textSize = parseStorefrontTextSize(row.storefrontTextSize);
  const value = {
    palette: palette.ok ? palette.value : null,
    textSize: textSize.ok ? textSize.value : null,
  };
  return value.palette === null && value.textSize === null ? null : value;
}

/** The account columns read; the credential comes from its own table (never in a list). */
const SELECTED = {
  id: true,
  marketId: true,
  population: true,
  email: true,
  emailNormalized: true,
  displayName: true,
  timezone: true,
  locale: true,
  storefrontPalette: true,
  storefrontTextSize: true,
  pendingEmail: true,
  pendingEmailNormalized: true,
  pendingEmailRequestedAt: true,
  status: true,
  emailVerifiedAt: true,
  existingAccountNoticeAt: true,
  signedUpAt: true,
  version: true,
  createdAt: true,
  passwordCredential: { select: { passwordHash: true, changedAt: true, isSet: true } },
} as const;

/** One account row as {@link SELECTED} reads it. */
interface SelectedRow {
  readonly id: string;
  readonly marketId: string;
  readonly population: string;
  readonly email: string;
  readonly emailNormalized: string;
  readonly displayName: string | null;
  readonly timezone: string | null;
  readonly locale: string | null;
  readonly storefrontPalette: string | null;
  readonly storefrontTextSize: string | null;
  readonly pendingEmail: string | null;
  readonly pendingEmailNormalized: string | null;
  readonly pendingEmailRequestedAt: Date | null;
  readonly status: string;
  readonly emailVerifiedAt: Date | null;
  readonly existingAccountNoticeAt: Date | null;
  readonly signedUpAt: Date;
  readonly version: number;
  readonly createdAt: Date;
  readonly passwordCredential: {
    readonly passwordHash: string;
    readonly changedAt: Date;
    readonly isSet: boolean;
  } | null;
}

/**
 * {@link AccountRepository} on `identity.accounts` and `identity.password_credentials` (data
 * design 3.3). Every statement goes through `PrismaService.tx(market)` with `marketId` at the
 * top level of `where`, so the market guard checks it (P 4); writes are single statements per
 * table, never nested (C10). A known constraint violation becomes a domain error; nothing of
 * the driver error is logged or returned (I15).
 */
const DIRECTORY_SELECT = {
  id: true,
  email: true,
  displayName: true,
  status: true,
  emailVerifiedAt: true,
  signedUpAt: true,
} as const;

function toDirectoryRow(row: {
  id: string;
  email: string;
  displayName: string | null;
  status: string;
  emailVerifiedAt: Date | null;
  signedUpAt: Date;
}): CustomerDirectoryRow {
  return {
    id: row.id as Id<'Account'>,
    email: row.email,
    displayName: row.displayName,
    status: row.status === 'disabled' ? 'disabled' : 'active',
    emailVerifiedAt:
      row.emailVerifiedAt === null
        ? null
        : Temporal.Instant.fromEpochMilliseconds(row.emailVerifiedAt.getTime()),
    signedUpAt: Temporal.Instant.fromEpochMilliseconds(row.signedUpAt.getTime()),
  };
}

/** Addresses per customer lookup of {@link PrismaAccountRepository.customerAccountsTiedToStaff}. */
const STAFF_ADDRESS_CHUNK = 1000;

export class PrismaAccountRepository implements AccountRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subjectKeys: SubjectKeyService,
  ) {}

  async findByEmail(
    market: MarketContext,
    population: Population,
    emailNormalized: string,
  ): Promise<Account | null> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, population, emailNormalized },
      select: SELECTED,
    });
    return row === null ? null : this.restore(row);
  }

  async findById(market: MarketContext, id: Id<'Account'>): Promise<Account | null> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECTED,
    });
    return row === null ? null : this.restore(row);
  }

  async lockCredential(market: MarketContext, id: Id<'Account'>): Promise<boolean> {
    // An UPDATE that changes no value takes the row's write lock (FOR NO KEY UPDATE strength)
    // until the unit ends; a concurrent holder makes this statement wait, under the login
    // role's lock_timeout (55P03 is a TransactionConflictError at once, P 3.1 row 7). It writes
    // a new row version and touches no index column, so it is HOT-eligible (measured 97.7 % in
    // steady state; data design 3.3).
    const { count } = await this.prisma.tx(market).identityAccount.updateMany({
      where: { marketId: market.marketId, id },
      data: { version: { increment: 0 } },
    });
    return count === 1;
  }

  async existsInPopulation(market: MarketContext, population: Population): Promise<boolean> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, population },
      select: { id: true },
    });
    return row !== null;
  }

  async firstInPopulation(
    market: MarketContext,
    population: Population,
    limit: number,
  ): Promise<readonly { readonly id: Id<'Account'>; readonly status: 'active' | 'disabled' }[]> {
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: { marketId: market.marketId, population },
      select: { id: true, status: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id as Id<'Account'>,
      status: row.status === 'active' ? 'active' : 'disabled',
    }));
  }

  async customerSummaries(
    market: MarketContext,
    ids: readonly Id<'Account'>[],
  ): Promise<readonly CustomerSummaryRow[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: { marketId: market.marketId, population: 'customer', id: { in: [...ids] } },
      select: { id: true, displayName: true, email: true },
    });
    return rows.map((row) => ({
      id: row.id as Id<'Account'>,
      displayName: row.displayName,
      email: row.email,
    }));
  }

  async customerDirectoryRows(market: MarketContext, ids: readonly Id<'Account'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: { marketId: market.marketId, population: 'customer', id: { in: [...ids] } },
      select: DIRECTORY_SELECT,
    });
    return rows.map(toDirectoryRow);
  }

  async customerDirectoryPage(market: MarketContext, after: Id<'Account'> | null, limit: number) {
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: {
        marketId: market.marketId,
        population: 'customer',
        ...(after === null ? {} : { id: { gt: after } }),
      },
      orderBy: { id: 'asc' },
      take: limit,
      select: DIRECTORY_SELECT,
    });
    return rows.map(toDirectoryRow);
  }

  async searchCustomerIdsByName(
    market: MarketContext,
    term: string,
    limit: number,
    emailNormalized: string | null = null,
  ): Promise<readonly Id<'Account'>[]> {
    const byName = {
      displayName: { contains: escapeLikeTerm(term), mode: 'insensitive' as const },
    };
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: {
        marketId: market.marketId,
        population: 'customer',
        // An address matches only whole (the unique market, population, address index).
        ...(emailNormalized === null ? byName : { OR: [byName, { emailNormalized }] }),
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id as Id<'Account'>);
  }

  async customerSharesAddressWithSellerMember(
    market: MarketContext,
    customerId: Id<'Account'>,
    sellerId: Id<'Seller'>,
    members: TeamMembersAsked,
  ): Promise<boolean> {
    const tx = this.prisma.tx(market);
    const customer = await tx.identityAccount.findFirst({
      where: { marketId: market.marketId, population: 'customer', id: customerId },
      select: { emailNormalized: true },
    });
    if (customer === null) return false;
    const member = await tx.identitySellerMembership.findFirst({
      where: {
        marketId: market.marketId,
        sellerId,
        ...(members === 'active' ? { state: 'active' as const } : {}),
        account: {
          marketId: market.marketId,
          population: 'seller',
          emailNormalized: customer.emailNormalized,
        },
      },
      select: { id: true },
    });
    return member !== null;
  }

  async sellersSharingAddressWithCustomer(
    market: MarketContext,
    customerId: Id<'Account'>,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<readonly Id<'Seller'>[]> {
    const tx = this.prisma.tx(market);
    const customer = await tx.identityAccount.findFirst({
      where: { marketId: market.marketId, population: 'customer', id: customerId },
      select: { emailNormalized: true },
    });
    if (customer === null) return [];
    const members = await tx.identitySellerMembership.findMany({
      where: {
        marketId: market.marketId,
        sellerId: { in: [...sellerIds] },
        account: {
          marketId: market.marketId,
          population: 'seller',
          emailNormalized: customer.emailNormalized,
        },
      },
      select: { sellerId: true },
      distinct: ['sellerId'],
    });
    return members.map((member) => member.sellerId as Id<'Seller'>);
  }

  async customerSharesAddressWithAdmin(
    market: MarketContext,
    customerId: Id<'Account'>,
    adminId: Id<'Account'>,
  ): Promise<boolean | null> {
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: {
        marketId: market.marketId,
        OR: [
          { population: 'customer', id: customerId },
          { population: 'admin', id: adminId },
        ],
      },
      select: { emailNormalized: true },
    });
    return rows.length === 2 ? rows[0]!.emailNormalized === rows[1]!.emailNormalized : null;
  }

  async customerAccountsTiedToStaff(
    market: MarketContext,
  ): Promise<readonly StaffTiedCustomerAccount[]> {
    const tx = this.prisma.tx(market);
    // Every membership row, whatever its state: a removed member is still not an outside buyer of
    // that shop. Served by seller_memberships (market_id, seller_id, state) and the account key.
    const members = await tx.identitySellerMembership.findMany({
      where: {
        marketId: market.marketId,
        account: { marketId: market.marketId, population: 'seller' },
      },
      select: { sellerId: true, account: { select: { emailNormalized: true } } },
      // Bounded: one more than the ceiling tells that it was passed.
      take: MAX_STAFF_TIED_ACCOUNTS + 1,
    });
    const admins = await tx.identityAccount.findMany({
      where: { marketId: market.marketId, population: 'admin' },
      select: { emailNormalized: true },
      take: MAX_STAFF_TIED_ACCOUNTS + 1,
    });
    if (members.length > MAX_STAFF_TIED_ACCOUNTS || admins.length > MAX_STAFF_TIED_ACCOUNTS) {
      throw new Error('identity: too many staff accounts to tie');
    }
    /** Address to the sellers it is a team member of; `null` in the set marks an admin address. */
    const tiesByAddress = new Map<string, Set<string | null>>();
    const tie = (address: string, sellerId: string | null) => {
      const ties = tiesByAddress.get(address);
      if (ties === undefined) tiesByAddress.set(address, new Set([sellerId]));
      else ties.add(sellerId);
    };
    for (const member of members) tie(member.account.emailNormalized, member.sellerId);
    for (const admin of admins) tie(admin.emailNormalized, null);
    const addresses = [...tiesByAddress.keys()].sort();
    const rows: StaffTiedCustomerAccount[] = [];
    // The customer side through the unique key (market_id, population, email_normalized).
    for (let at = 0; at < addresses.length; at += STAFF_ADDRESS_CHUNK) {
      const customers = await tx.identityAccount.findMany({
        where: {
          marketId: market.marketId,
          population: 'customer',
          emailNormalized: { in: addresses.slice(at, at + STAFF_ADDRESS_CHUNK) },
        },
        select: { id: true, emailNormalized: true },
      });
      for (const customer of customers) {
        for (const sellerId of tiesByAddress.get(customer.emailNormalized) ?? []) {
          rows.push({
            accountId: customer.id as Id<'Account'>,
            sellerId: sellerId === null ? null : (sellerId as Id<'Seller'>),
          });
          if (rows.length > MAX_STAFF_TIED_ACCOUNTS) {
            throw new Error('identity: too many customer accounts tied to staff');
          }
        }
      }
    }
    return rows;
  }

  async customerStatus(
    market: MarketContext,
    id: Id<'Account'>,
  ): Promise<'active' | 'disabled' | null> {
    const row = await this.prisma.tx(market).identityAccount.findFirst({
      where: { marketId: market.marketId, population: 'customer', id },
      select: { status: true },
    });
    if (row === null) return null;
    // Any other value is a malformed row: answered as closed, never as active.
    return row.status === 'active' ? 'active' : 'disabled';
  }

  private restore(row: SelectedRow): Account {
    const credential = row.passwordCredential;
    const marketId = parseMarketId(row.marketId);
    if (
      credential === null ||
      !marketId.ok ||
      !(POPULATIONS as readonly string[]).includes(row.population) ||
      (row.status !== 'active' && row.status !== 'disabled')
    ) {
      // The database guarantees at most one credential, not exactly one (data design 5).
      throw new Error('identity.accounts: a stored account is incomplete or malformed');
    }
    const state: AccountState = {
      id: row.id as Id<'Account'>,
      marketId: marketId.value,
      population: row.population as Population,
      email: { typed: row.email, normalized: row.emailNormalized },
      displayName: row.displayName,
      timezone: row.timezone,
      locale: row.locale,
      appearance: appearanceOf(row),
      pendingEmail:
        row.pendingEmail === null || row.pendingEmailNormalized === null
          ? null
          : { typed: row.pendingEmail, normalized: row.pendingEmailNormalized },
      pendingEmailRequestedAt: toOptionalInstant(row.pendingEmailRequestedAt),
      status: row.status,
      emailVerifiedAt: toOptionalInstant(row.emailVerifiedAt),
      existingAccountNoticeAt: toOptionalInstant(row.existingAccountNoticeAt),
      signedUpAt: toInstant(row.signedUpAt),
      createdAt: toInstant(row.createdAt),
      version: row.version,
      credential: {
        passwordHash: credential.passwordHash,
        changedAt: toInstant(credential.changedAt),
        isSet: credential.isSet,
      },
    };
    return Account.restore(state);
  }

  async add(market: MarketContext, account: Account): Promise<Result<void, AccountAddRefused>> {
    const state = account.state;
    const transaction = this.prisma.tx(market);
    try {
      await this.subjectKeys.createKey(market, state.id);
      await transaction.identityAccount.create({
        data: {
          id: state.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          population: state.population,
          email: state.email.typed,
          emailNormalized: state.email.normalized,
          displayName: state.displayName,
          status: state.status,
          emailVerifiedAt: state.emailVerifiedAt === null ? null : toDate(state.emailVerifiedAt),
          existingAccountNoticeAt:
            state.existingAccountNoticeAt === null ? null : toDate(state.existingAccountNoticeAt),
          signedUpAt: toDate(state.signedUpAt),
          version: state.version,
          createdAt: toDate(state.createdAt),
        },
        select: { id: true },
      });
      await transaction.identityPasswordCredential.create({
        data: {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: state.id,
          passwordHash: state.credential.passwordHash,
          changedAt: toDate(state.credential.changedAt),
          isSet: state.credential.isSet !== false,
        },
        select: { accountId: true },
      });
      return ok(undefined);
    } catch (error) {
      const constraint = this.prisma.violatedConstraint(error);
      if (constraint === EMAIL_TAKEN) return err({ code: 'account.email-taken' });
      if (constraint !== null && VALIDATION_CHECKS.has(constraint)) {
        return err({ code: 'validation.failed' });
      }
      throw error;
    }
  }

  async save(market: MarketContext, account: Account): Promise<void> {
    const state = account.state;
    const expected = account.persistedVersion;
    if (expected === null) throw new Error('save: the account was never stored; use add');
    if (state.version === expected) return;
    const transaction = this.prisma.tx(market);
    const pending = state.pendingEmail ?? null;
    const pendingAt = state.pendingEmailRequestedAt ?? null;
    let count: number;
    try {
      ({ count } = await transaction.identityAccount.updateMany({
        where: { marketId: market.marketId, id: state.id, version: expected },
        data: {
          // The sign-in address changes only through a confirmed email change (customers admin
          // email change); the unique key decides a clash, which rolls the caller's unit back.
          email: state.email.typed,
          emailNormalized: state.email.normalized,
          pendingEmail: pending?.typed ?? null,
          pendingEmailNormalized: pending?.normalized ?? null,
          pendingEmailRequestedAt: pendingAt === null ? null : toDate(pendingAt),
          displayName: state.displayName,
          timezone: state.timezone ?? null,
          locale: state.locale ?? null,
          storefrontPalette: state.appearance?.palette ?? null,
          storefrontTextSize: state.appearance?.textSize ?? null,
          // Slice 8b: disable and enable. Written under the version guard, in the caller's
          // serializable unit (HF8: every writer of accounts.status).
          status: state.status,
          ...(account.enabledAt === null ? {} : { enabledAt: toDate(account.enabledAt) }),
          emailVerifiedAt: state.emailVerifiedAt === null ? null : toDate(state.emailVerifiedAt),
          signedUpAt: toDate(state.signedUpAt),
          existingAccountNoticeAt:
            state.existingAccountNoticeAt === null ? null : toDate(state.existingAccountNoticeAt),
          version: state.version,
        },
      }));
    } catch (error) {
      if (this.prisma.violatedConstraint(error) === EMAIL_TAKEN) {
        throw new AccountEmailTakenError(state.id);
      }
      throw error;
    }
    if (count !== 1) throw new StaleAggregateError('account', state.id);
    // A change of the credential goes through its root, whose version rose above (data 3.3);
    // the row is rewritten only when the credential changed (Mojtaba N-b).
    if (!account.credentialChanged) return;
    await transaction.identityPasswordCredential.updateMany({
      where: { marketId: market.marketId, accountId: state.id },
      data: {
        passwordHash: state.credential.passwordHash,
        changedAt: toDate(state.credential.changedAt),
        isSet: state.credential.isSet !== false,
      },
    });
  }

  async unverifiedSignedUpBefore(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<Id<'Account'>[]> {
    const rows = await this.prisma.tx(market).identityAccount.findMany({
      where: {
        marketId: market.marketId,
        emailVerifiedAt: null,
        signedUpAt: { lt: toDate(before) },
      },
      select: { id: true },
      orderBy: { signedUpAt: 'asc' },
      take: limit,
    });
    return rows.map((row) => row.id as Id<'Account'>);
  }

  async remove(market: MarketContext, account: Account): Promise<void> {
    const state = account.state;
    const expected = account.persistedVersion;
    if (expected === null) throw new Error('remove: the account was never stored');
    await this.subjectKeys.destroyKey(market, state.id);
    const { count } = await this.prisma.tx(market).identityAccount.deleteMany({
      where: { marketId: market.marketId, id: state.id, version: expected },
    });
    if (count !== 1) throw new StaleAggregateError('account', state.id);
  }
}
