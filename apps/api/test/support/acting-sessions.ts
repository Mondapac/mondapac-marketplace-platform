import { Temporal, type Id, type MarketContext } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import type { PrismaService } from '../../src/platform/persistence/prisma.service';
import type {
  ActingSelector,
  ActingSessionForAuthentication,
  ActingSessionRepository,
  EndedActingSession,
} from '../../src/modules/identity/application/ports/acting-session.repository';
import type {
  ActingEndedReason,
  ActingSession,
} from '../../src/modules/identity/domain/acting-session';
import type { SellerAccessStateCode } from '../../src/modules/identity/domain/seller-access';
import type { Session } from '../../src/modules/identity/domain/session';
import { PrismaActingSessionRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-acting-session.repository';
import { PrismaSessionRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-session.repository';

/** What the fake reads of the people an opening stands on. */
export interface ActingPeople {
  account(market: MarketContext, id: Id<'Account'>): { population: string; status: string } | null;
  sessionsInvalidatedAt(id: Id<'Account'>): Temporal.Instant | null;
  session(id: Id<'Session'>): Session | null;
  activeSellerOf(market: MarketContext, id: Id<'Account'>): Id<'Seller'> | null;
  sellerAccess(market: MarketContext, id: Id<'Seller'>): SellerAccessStateCode | null;
}

interface StoredActingSession {
  session: ActingSession;
  handoverHash: string | null;
  tokenHash: string | null;
  endedReason: ActingEndedReason | null;
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
const passed = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  Temporal.Instant.compare(at, now) <= 0;

/** {@link ActingSessionRepository} without a database; test/db/ covers the real one. */
export class InMemoryActingSessions implements ActingSessionRepository {
  readonly rows: StoredActingSession[] = [];
  readonly views: string[] = [];

  constructor(private readonly people: ActingPeople) {}

  add(_market: MarketContext, session: ActingSession, handoverHash: Uint8Array): Promise<void> {
    const open = this.rows.some(
      (row) =>
        row.session.endedAt === null && row.session.adminAccountId === session.adminAccountId,
    );
    // The partial unique index of the table: one open row per admin.
    if (open) return Promise.reject(new Error('acting_sessions_one_open_per_admin'));
    this.rows.push({
      session,
      handoverHash: hex(handoverHash),
      tokenHash: null,
      endedReason: null,
    });
    return Promise.resolve();
  }

  findByHandover(market: MarketContext, hash: Uint8Array) {
    return Promise.resolve(this.#found(market, (row) => row.handoverHash === hex(hash)));
  }

  findForAuthentication(market: MarketContext, hash: Uint8Array) {
    return Promise.resolve(this.#found(market, (row) => row.tokenHash === hex(hash)));
  }

  redeem(
    market: MarketContext,
    handoverHash: Uint8Array,
    tokenHash: Uint8Array,
    now: Temporal.Instant,
  ): Promise<boolean> {
    const row = this.#of(market).find((r) => r.handoverHash === hex(handoverHash));
    if (
      row === undefined ||
      row.session.endedAt !== null ||
      passed(row.session.handoverExpiresAt, now)
    ) {
      return Promise.resolve(false);
    }
    row.handoverHash = null;
    row.tokenHash = hex(tokenHash);
    row.session = { ...row.session, lastSeenAt: now };
    return Promise.resolve(true);
  }

  findById(market: MarketContext, id: Id<'Session'>): Promise<ActingSession | null> {
    return Promise.resolve(this.#of(market).find((r) => r.session.id === id)?.session ?? null);
  }

  touch(
    market: MarketContext,
    id: Id<'Session'>,
    now: Temporal.Instant,
    lastSeenBefore: Temporal.Instant,
  ): Promise<void> {
    const row = this.#of(market).find((r) => r.session.id === id);
    if (row?.session.endedAt === null && passed(row.session.lastSeenAt, lastSeenBefore)) {
      row.session = { ...row.session, lastSeenAt: now };
    }
    return Promise.resolve();
  }

  countOpenedSince(market: MarketContext, admin: Id<'Account'>, since: Temporal.Instant) {
    return Promise.resolve(
      this.#of(market).filter(
        (r) => r.session.adminAccountId === admin && !passed(r.session.createdAt, since),
      ).length,
    );
  }

  adminsWithOpen(market: MarketContext): Promise<readonly Id<'Account'>[]> {
    return Promise.resolve(
      this.#of(market)
        .filter((r) => r.session.endedAt === null)
        .map((r) => r.session.adminAccountId),
    );
  }

  end(
    market: MarketContext,
    selector: ActingSelector,
    reason: ActingEndedReason,
    now: Temporal.Instant,
  ): Promise<readonly EndedActingSession[]> {
    const ended: EndedActingSession[] = [];
    for (const row of this.#of(market)) {
      if (row.session.endedAt !== null || !this.#selected(row, selector)) continue;
      row.session = { ...row.session, endedAt: now };
      row.endedReason = reason;
      const { id, adminAccountId, sellerId, ownerAccountId } = row.session;
      ended.push({ id, adminAccountId, sellerId, ownerAccountId });
    }
    return Promise.resolve(ended);
  }

  markViewed(
    _market: MarketContext,
    id: Id<'Session'>,
    view: string,
    targetId: string,
  ): Promise<boolean> {
    const key = `${id}|${view}|${targetId}`;
    if (this.views.includes(key)) return Promise.resolve(false);
    this.views.push(key);
    return Promise.resolve(true);
  }

  purgeExpired(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const gone = this.#of(market).filter(
      (r) => Temporal.Instant.compare(r.session.absoluteExpiresAt, before) < 0,
    );
    for (const row of gone) this.rows.splice(this.rows.indexOf(row), 1);
    return Promise.resolve(gone.length);
  }

  #of(market: MarketContext): StoredActingSession[] {
    return this.rows.filter((row) => row.session.marketId === market.marketId);
  }

  #selected(row: StoredActingSession, selector: ActingSelector): boolean {
    const { session } = row;
    if ('expiredAt' in selector) {
      return (
        passed(session.absoluteExpiresAt, selector.expiredAt) ||
        (row.tokenHash === null && passed(session.handoverExpiresAt, selector.expiredAt))
      );
    }
    return Object.entries(selector).every(
      ([field, value]) => session[field as keyof ActingSession] === value,
    );
  }

  #found(
    market: MarketContext,
    matches: (row: StoredActingSession) => boolean,
  ): ActingSessionForAuthentication | null {
    const row = this.#of(market).find(matches);
    if (row === undefined) return null;
    const { session } = row;
    const active = (id: Id<'Account'>, population: string): boolean => {
      const account = this.people.account(market, id);
      return account?.population === population && account.status === 'active';
    };
    return {
      session,
      adminActive: active(session.adminAccountId, 'admin'),
      adminSessionsInvalidatedAt: this.people.sessionsInvalidatedAt(session.adminAccountId),
      adminSession: this.people.session(session.adminSessionId)!,
      ownerActive:
        active(session.ownerAccountId, 'seller') &&
        this.people.activeSellerOf(market, session.ownerAccountId) === session.sellerId,
      ownerSessionsInvalidatedAt: this.people.sessionsInvalidatedAt(session.ownerAccountId),
      sellerAccessState: this.people.sellerAccess(market, session.sellerId)!,
    };
  }
}

/** For a database spec that opens no seller's panel: an ended opening would need an audit row. */
const NO_AUDIT: AuditWriter = {
  record: () => Promise.reject(new Error('this spec did not expect an opening to end')),
};

/** The session repository of a database spec, with the openings' repository it ends. */
export function prismaSessions(
  prisma: PrismaService,
  audit: AuditWriter = NO_AUDIT,
): PrismaSessionRepository {
  return new PrismaSessionRepository(prisma, {
    acting: new PrismaActingSessionRepository(prisma),
    audit,
  });
}

/** What {@link prismaSessions} ends with, for a use case that takes the two itself. */
export function prismaActing(prisma: PrismaService, audit: AuditWriter = NO_AUDIT) {
  return { acting: new PrismaActingSessionRepository(prisma), audit };
}
