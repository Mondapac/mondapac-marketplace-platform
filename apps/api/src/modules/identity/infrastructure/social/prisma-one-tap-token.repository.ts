import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  OneTapTicket,
  OneTapTokenRepository,
} from '../../application/ports/one-tap-token.repository';
import {
  SIGN_IN_PROVIDERS,
  type SignInProviderName,
} from '../../application/ports/sign-in-providers';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/**
 * {@link OneTapTokenRepository} on `identity.one_tap_tokens`. Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where` (P 4). Rows are added and
 * deleted, never changed.
 */
export class PrismaOneTapTokenRepository implements OneTapTokenRepository {
  constructor(private readonly prisma: PrismaService) {}

  async useNonce(
    market: MarketContext,
    provider: SignInProviderName,
    nonceHash: Uint8Array,
    keptUntil: Temporal.Instant,
    now: Temporal.Instant,
  ): Promise<boolean> {
    // INSERT ... ON CONFLICT DO NOTHING: it waits for a concurrent insert of the same key, and a
    // refused one leaves the unit usable.
    const { count } = await this.prisma.tx(market).identityOneTapToken.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          purpose: 'nonce',
          tokenHash: Uint8Array.from(nonceHash),
          provider,
          expiresAt: toDate(keptUntil),
          createdAt: toDate(now),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async addTicket(
    market: MarketContext,
    ticketHash: Uint8Array,
    ticket: OneTapTicket,
    now: Temporal.Instant,
  ): Promise<void> {
    await this.prisma.tx(market).identityOneTapToken.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        purpose: 'ticket',
        tokenHash: Uint8Array.from(ticketHash),
        provider: ticket.provider,
        subject: ticket.subject,
        email: ticket.email,
        expiresAt: toDate(ticket.expiresAt),
        createdAt: toDate(now),
      },
      select: { purpose: true },
    });
  }

  async findTicket(
    market: MarketContext,
    ticketHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<OneTapTicket | null> {
    const row = await this.prisma.tx(market).identityOneTapToken.findFirst({
      where: {
        marketId: market.marketId,
        purpose: 'ticket',
        tokenHash: Uint8Array.from(ticketHash),
        expiresAt: { gt: toDate(now) },
      },
      select: { provider: true, subject: true, email: true, expiresAt: true },
    });
    if (row === null) return null;
    const { provider, subject, email } = row;
    if (
      !(SIGN_IN_PROVIDERS as readonly string[]).includes(provider) ||
      subject === null ||
      email === null
    ) {
      throw new Error('identity.one_tap_tokens: a stored ticket is malformed');
    }
    return {
      provider: provider as SignInProviderName,
      subject,
      email,
      expiresAt: Temporal.Instant.fromEpochMilliseconds(row.expiresAt.getTime()),
    };
  }

  async dropTicket(market: MarketContext, ticketHash: Uint8Array): Promise<boolean> {
    const { count } = await this.prisma.tx(market).identityOneTapToken.deleteMany({
      where: {
        marketId: market.marketId,
        purpose: 'ticket',
        tokenHash: Uint8Array.from(ticketHash),
      },
    });
    return count === 1;
  }

  async purgeExpired(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).identityOneTapToken.deleteMany({
      where: { marketId: market.marketId, expiresAt: { lt: toDate(before) } },
    });
    return count;
  }
}
