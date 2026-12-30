import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import type { SellerSignUpSwitch } from '../../../platform/market-config/seller-sign-up-switch';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SettingsFacade } from '../../settings';
import type {
  ApplicationReminderPolicy,
  ApplicationReminderStore,
  ReminderCandidate,
  ReminderStopTokens,
} from '../application/ports/application-reminders';
import { REMINDERS_MAX, type RemindersSent } from '../domain/application-reminder';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SENT = { sentCount: true, lastSentAt: true, stoppedAt: true } as const;
const sentFrom = (
  row: { sentCount: number; lastSentAt: Date; stoppedAt: Date | null } | null,
): RemindersSent | null =>
  row === null
    ? null
    : {
        sentCount: row.sentCount,
        lastSentAt: toInstant(row.lastSentAt),
        stoppedAt: row.stoppedAt === null ? null : toInstant(row.stoppedAt),
      };

/** {@link ApplicationReminderStore} on PostgreSQL. Every statement names the Market. */
export class PrismaApplicationReminderStore implements ApplicationReminderStore {
  constructor(private readonly prisma: PrismaService) {}

  async candidates(
    market: MarketContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: Id<'Seller'> | null,
    limit: number,
  ): Promise<readonly ReminderCandidate[]> {
    const rows = await this.prisma.tx(market).sellersSellerFile.findMany({
      where: {
        marketId: market.marketId,
        lastChangedAt: { gte: toDate(span.from), lte: toDate(span.to) },
        approvedRevisionId: null,
        decisionIntent: null,
        revisions: { none: {} },
        OR: [
          { reminders: { is: null } },
          { reminders: { is: { stoppedAt: null, sentCount: { lt: REMINDERS_MAX } } } },
        ],
        ...(after === null ? {} : { sellerId: { gt: after } }),
      },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true, lastChangedAt: true, reminders: { select: SENT } },
    });
    return rows.map((row) => ({
      sellerId: row.sellerId as Id<'Seller'>,
      lastWorkAt: toInstant(row.lastChangedAt),
      sent: sentFrom(row.reminders),
    }));
  }

  async sentOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<RemindersSent | null> {
    return sentFrom(
      await this.prisma.tx(market).sellersApplicationReminders.findFirst({
        where: { marketId: market.marketId, sellerId },
        select: SENT,
      }),
    );
  }

  async everSubmitted(market: MarketContext, sellerId: Id<'Seller'>): Promise<boolean> {
    const row = await this.prisma.tx(market).sellersBusinessFileRevision.findFirst({
      where: { marketId: market.marketId, sellerId },
      select: { id: true },
    });
    return row !== null;
  }

  async count(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    sent: RemindersSent | null,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { sellersApplicationReminders } = this.prisma.tx(market);
    const own = { marketId: market.marketId, sellerId };
    const { count } =
      sent === null
        ? await sellersApplicationReminders.createMany({
            data: [{ ...own, tenantId: market.tenantId, sentCount: 1, lastSentAt: toDate(now) }],
            skipDuplicates: true,
          })
        : await sellersApplicationReminders.updateMany({
            where: { ...own, sentCount: sent.sentCount, stoppedAt: null },
            data: { sentCount: sent.sentCount + 1, lastSentAt: toDate(now) },
          });
    return count === 1;
  }

  async stop(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).sellersApplicationReminders.updateMany({
      where: { marketId: market.marketId, sellerId, stoppedAt: null },
      data: { stoppedAt: toDate(now) },
    });
    return count === 1;
  }
}

const SECRET_BYTES = 32;
/** The HKDF info of the link's key, apart from every other key of the sellers stack secret. */
const TOKEN_INFO = 'sellers.application-reminder-stop';
const TOKEN = /^r1\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{43})$/;

/**
 * {@link ReminderStopTokens}: `r1.<seller id>.<mac>`, HMAC-SHA-256 under a key derived from the sellers
 * stack secret. The Market is in the MAC and not in the token. All it can do is stop the reminders of
 * one application. Compared in constant time; never logged.
 */
export class HmacReminderStopTokens implements ReminderStopTokens {
  readonly #key: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) throw new TypeError('The sellers secret is 32 bytes');
    this.#key = Buffer.from(
      hkdfSync('sha256', secret, new Uint8Array(0), TOKEN_INFO, SECRET_BYTES),
    );
  }

  tokenOf(market: MarketContext, sellerId: Id<'Seller'>): string {
    return `r1.${sellerId}.${this.#mac(market, sellerId).toString('base64url')}`;
  }

  sellerOf(market: MarketContext, token: unknown): Id<'Seller'> | null {
    const match = typeof token === 'string' && token.length <= 100 ? TOKEN.exec(token) : null;
    if (match === null) return null;
    const sellerId = parseId<'Seller'>(match[1]!);
    if (!sellerId.ok) return null;
    const given = Buffer.from(match[2]!, 'base64url');
    const expected = this.#mac(market, sellerId.value);
    return given.length === expected.length && timingSafeEqual(given, expected)
      ? sellerId.value
      : null;
  }

  #mac(market: MarketContext, sellerId: string): Buffer {
    return createHmac('sha256', this.#key)
      .update(JSON.stringify([market.marketId, sellerId]))
      .digest();
  }
}

/** {@link ApplicationReminderPolicy} on the admin's two switches of the Seller sign-up page. */
export class SettingsApplicationReminderPolicy implements ApplicationReminderPolicy {
  constructor(
    private readonly settings: Pick<SettingsFacade, 'sellerApplicationReminders'>,
    private readonly signUp: SellerSignUpSwitch,
  ) {}

  automatic(context: CallContext): Promise<boolean> {
    return this.settings.sellerApplicationReminders(context);
  }

  signUpOpen(context: CallContext): Promise<boolean> {
    return this.signUp.isOpen(context);
  }
}
