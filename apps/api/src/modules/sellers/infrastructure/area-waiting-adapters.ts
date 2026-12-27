import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellerSignUpSwitch } from '../../../platform/market-config/seller-sign-up-switch';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { RetentionPeriods } from '../../../platform/retention/retention-periods';
import type { SubjectKeyService } from '../../../platform/subject-keys/subject-key-service';
import type {
  AreaWaitingEntry,
  AreaWaitingEntryId,
  AreaWaitingOver,
  AreaWaitingPolicy,
  AreaWaitingSecrets,
  AreaWaitingStore,
  NewAreaWaitingEntry,
} from '../application/ports/area-waiting';
import type { WaitingEmail } from '../domain/area-waiting';
import { AREA_WAITING_EMAIL_LABEL } from './seller-file-labels';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const isUniqueViolation = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 'P2002';

const whereOver = (market: MarketContext, over: AreaWaitingOver) => ({
  marketId: market.marketId,
  ...('unconfirmedBefore' in over
    ? { confirmedAt: null, createdAt: { lte: toDate(over.unconfirmedBefore) } }
    : { confirmedAt: { lt: toDate(over.confirmedBefore) } }),
});

/** {@link AreaWaitingStore} on PostgreSQL; the address is sealed under the entry's own subject key. */
export class PrismaAreaWaitingStore implements AreaWaitingStore {
  constructor(
    private readonly prisma: PrismaService,
    private readonly keys: SubjectKeyService,
  ) {}

  async add(market: MarketContext, entry: NewAreaWaitingEntry): Promise<void> {
    await this.keys.createKey(market, entry.id);
    const sealed = await this.keys.encrypt(market, entry.id, AREA_WAITING_EMAIL_LABEL, entry.email);
    if (!sealed.ok) throw new Error('area-waiting: a new key was destroyed');
    await this.prisma.tx(market).sellersAreaWaitingEntry.create({
      data: {
        id: entry.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        emailCiphertext: sealed.value,
        emailIndex: Uint8Array.from(entry.emailIndex),
        postcode: entry.postcode,
        consentVersion: entry.consentVersion,
        createdAt: toDate(entry.createdAt),
        confirmedAt: null,
        mailAttempts: 0,
        nextMailAt: null,
      },
      select: { id: true },
    });
  }

  async find(market: MarketContext, id: AreaWaitingEntryId): Promise<AreaWaitingEntry | null> {
    const row = await this.prisma.tx(market).sellersAreaWaitingEntry.findFirst({
      where: { marketId: market.marketId, id },
      select: { emailIndex: true, postcode: true, createdAt: true, confirmedAt: true },
    });
    return row === null
      ? null
      : {
          id,
          emailIndex: row.emailIndex,
          postcode: row.postcode,
          createdAt: toInstant(row.createdAt),
          confirmedAt: row.confirmedAt === null ? null : toInstant(row.confirmedAt),
        };
  }

  async emailOf(market: MarketContext, id: AreaWaitingEntryId): Promise<string | null> {
    const row = await this.prisma.tx(market).sellersAreaWaitingEntry.findFirst({
      where: { marketId: market.marketId, id },
      select: { emailCiphertext: true },
    });
    if (row === null) return null;
    const opened = await this.keys.decrypt(
      market,
      id,
      AREA_WAITING_EMAIL_LABEL,
      row.emailCiphertext,
    );
    return opened.ok ? opened.value : null;
  }

  async confirm(
    market: MarketContext,
    entry: AreaWaitingEntry,
    { now, madeAfter }: { readonly now: Temporal.Instant; readonly madeAfter: Temporal.Instant },
  ): Promise<'confirmed' | 'gone' | 'raced'> {
    const { marketId } = market;
    const older = await this.prisma.tx(market).sellersAreaWaitingEntry.findMany({
      where: {
        marketId,
        emailIndex: Uint8Array.from(entry.emailIndex),
        confirmedAt: { not: null },
        id: { not: entry.id },
      },
      select: { id: true },
    });
    for (const { id } of older) await this.#removeWhere(market, { marketId, id }, id);
    try {
      const { count } = await this.prisma.tx(market).sellersAreaWaitingEntry.updateMany({
        where: {
          marketId,
          id: entry.id,
          confirmedAt: null,
          createdAt: { gt: toDate(madeAfter) },
        },
        data: { confirmedAt: toDate(now) },
      });
      return count === 1 ? 'confirmed' : 'gone';
    } catch (error) {
      if (isUniqueViolation(error)) return 'raced';
      throw error;
    }
  }

  remove(market: MarketContext, id: AreaWaitingEntryId): Promise<boolean> {
    return this.#removeWhere(market, { marketId: market.marketId, id }, id);
  }

  async countOver(market: MarketContext, over: AreaWaitingOver, limit: number): Promise<number> {
    return this.prisma.tx(market).sellersAreaWaitingEntry.count({
      where: whereOver(market, over),
      take: limit,
    });
  }

  async removeOver(market: MarketContext, over: AreaWaitingOver, limit: number): Promise<number> {
    const rows = await this.prisma.tx(market).sellersAreaWaitingEntry.findMany({
      where: whereOver(market, over),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true },
    });
    let removed = 0;
    for (const { id } of rows) {
      // Asked again on the row itself: it may have been confirmed since the read.
      if (await this.#removeWhere(market, { ...whereOver(market, over), id }, id)) removed += 1;
    }
    return removed;
  }

  async waitingByPostcode(market: MarketContext): Promise<ReadonlyMap<string, number>> {
    const rows = await this.prisma.tx(market).sellersAreaWaitingEntry.groupBy({
      by: ['postcode'],
      where: { marketId: market.marketId, confirmedAt: { not: null } },
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.postcode, row._count._all]));
  }

  async dueForMail(
    market: MarketContext,
    postcodes: readonly string[],
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly { readonly id: AreaWaitingEntryId; readonly mailAttempts: number }[]> {
    const rows = await this.prisma.tx(market).sellersAreaWaitingEntry.findMany({
      where: {
        marketId: market.marketId,
        confirmedAt: { not: null },
        postcode: { in: [...postcodes] },
        OR: [{ nextMailAt: null }, { nextMailAt: { lte: toDate(now) } }],
      },
      orderBy: [{ confirmedAt: 'asc' }, { id: 'asc' }],
      take: limit,
      select: { id: true, mailAttempts: true },
    });
    return rows.map(({ id, mailAttempts }) => ({ id: idOf(id), mailAttempts }));
  }

  async claimMail(
    market: MarketContext,
    entry: { readonly id: AreaWaitingEntryId; readonly mailAttempts: number },
    nextMailAt: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersAreaWaitingEntry.updateMany({
      where: {
        marketId: market.marketId,
        id: entry.id,
        confirmedAt: { not: null },
        mailAttempts: entry.mailAttempts,
      },
      data: { mailAttempts: entry.mailAttempts + 1, nextMailAt: toDate(nextMailAt) },
    });
    return count === 1;
  }

  /** The row, and with it for good the key of its address. */
  async #removeWhere(
    market: MarketContext,
    where: { readonly marketId: string; readonly id: string },
    id: string,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersAreaWaitingEntry.deleteMany({ where });
    if (count === 0) return false;
    await this.keys.destroyKey(market, idOf(id));
    return true;
  }
}

function idOf(value: string): AreaWaitingEntryId {
  const id = parseId<'AreaWaitingEntry'>(value);
  if (!id.ok) throw new Error('area-waiting: a stored id is malformed');
  return id.value;
}

const SECRET_BYTES = 32;
/** The HKDF infos of the list's two keys, apart from every other key of the sellers stack secret. */
const EMAIL_INDEX_INFO = 'sellers.area-waiting-email';
const TOKEN_INFO = 'sellers.area-waiting-link';
const TOKEN = /^w1\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;

/**
 * {@link AreaWaitingSecrets}: HMAC-SHA-256 under keys derived with HKDF-SHA-256 from the sellers stack
 * secret. The token is `w1.<entry id>.<mac>`; the Market is in the MAC and not in the token, so a token
 * of one Market says nothing in another. Compared in constant time; nothing here is ever logged.
 */
export class HmacAreaWaitingSecrets implements AreaWaitingSecrets {
  readonly #indexKey: Buffer;
  readonly #tokenKey: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) throw new TypeError('The sellers secret is 32 bytes');
    const keyOf = (info: string) =>
      Buffer.from(hkdfSync('sha256', secret, new Uint8Array(0), info, SECRET_BYTES));
    this.#indexKey = keyOf(EMAIL_INDEX_INFO);
    this.#tokenKey = keyOf(TOKEN_INFO);
  }

  emailIndexOf(market: MarketContext, email: WaitingEmail): Uint8Array {
    return new Uint8Array(this.#mac(this.#indexKey, market, email));
  }

  tokenOf(market: MarketContext, id: AreaWaitingEntryId): string {
    return `w1.${id}.${this.#mac(this.#tokenKey, market, id).toString('base64url')}`;
  }

  entryOf(market: MarketContext, token: unknown): AreaWaitingEntryId | null {
    const match = typeof token === 'string' && token.length <= 100 ? TOKEN.exec(token) : null;
    if (match === null) return null;
    const id = parseId<'AreaWaitingEntry'>(match[1]!);
    if (!id.ok) return null;
    const given = Buffer.from(match[2]!, 'base64url');
    const expected = this.#mac(this.#tokenKey, market, id.value);
    return given.length === expected.length && timingSafeEqual(given, expected) ? id.value : null;
  }

  #mac(key: Buffer, market: MarketContext, value: string): Buffer {
    return createHmac('sha256', key)
      .update(JSON.stringify([market.marketId, value]))
      .digest();
  }
}

/** {@link AreaWaitingPolicy} on the Market file, the law rule and the admin's sign-up switch. */
export class PlatformAreaWaitingPolicy implements AreaWaitingPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly periods: Pick<RetentionPeriods, 'toDeleteBy'>,
    private readonly signUp: SellerSignUpSwitch,
  ) {}

  pagesOf(
    market: MarketContext,
  ): { readonly listPage: string; readonly signUpPage: string } | null {
    return this.markets.get(market.marketId).sellers?.areaWaitingList ?? null;
  }

  async monthsKept(context: CallContext): Promise<number | null> {
    return (await this.periods.toDeleteBy(context, 'area-waiting-list'))?.months ?? null;
  }

  signUpOpen(context: CallContext): Promise<boolean> {
    return this.signUp.isOpen(context);
  }
}
