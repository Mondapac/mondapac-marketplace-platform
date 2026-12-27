import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_ACCESS_VIEW } from '../../contracts/permissions';
import { SellerOwnerEmailRevealedAudit } from '../../domain/audit';
import { maskEmailAddress, parseEmailAddress } from '../../domain/email-address';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import type { AccessDecisionRepository } from '../ports/access-decision.repository';
import type { AccountRepository } from '../ports/account.repository';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { ReapplyAllowanceRepository } from '../ports/reapply-allowance.repository';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { SellerAccountReader } from '../ports/seller-account-reader';
import type { SignInRecordRepository } from '../ports/sign-in-record.repository';
import { readActingGrants, type GrantSubject } from '../roles/granting';
import { isActingAsSession, MAX_ACCESS_DECISIONS } from '../sellers/access-decision-reads';

export interface AdminSellerOwnerReadInput {
  /** As the caller passed it; parsed here, and never echoed when it does not parse. */
  readonly sellerId: string;
  /** True only on an explicit request to see the owner's address in clear (audited). */
  readonly reveal: boolean;
}

/** One suspension or reinstatement of the seller: kind, instant and who. Never the reason. */
export interface SellerSuspensionEntry {
  readonly kind: 'suspended' | 'reinstated';
  readonly decidedAt: Temporal.Instant;
  /** The deciding admin's display name (null when the account has none), or the system. */
  readonly decidedBy:
    { readonly kind: 'admin'; readonly displayName: string | null } | { readonly kind: 'system' };
}

/** One more application an admin allowed (sellers design R-7): when, who and the internal reason. */
export interface SellerReapplyAllowanceEntry {
  readonly allowedAt: Temporal.Instant;
  /** The admin's display name; null when the account has none. */
  readonly allowedBy: string | null;
  /** Personal: for this admin only, never logged. Null once the seller's key is destroyed. */
  readonly reason: string | null;
}

/**
 * The Owner & security tab of the admin seller page (seller page v2, phase 7). The owner's name
 * and address are PERSONAL DATA for the admin who asked only: never logged, never in an audit row.
 */
export interface AdminSellerOwnerView {
  readonly sellerId: Id<'Seller'>;
  readonly state: SellerAccessStateCode;
  readonly owner: {
    readonly displayName: string | null;
    /** Masked (`s***@g***.com`) unless `emailMasked` is false (an audited reveal). */
    readonly email: string;
    readonly emailMasked: boolean;
    readonly emailVerified: boolean;
    /** The latest successful sign-in the records still hold (kept for the Market's retention). */
    readonly lastSignInAt: Temporal.Instant | null;
    readonly secondFactor: 'on' | 'off';
  } | null;
  /** The pending owner invitation while the seller has no owner; the address is always masked. */
  readonly invitation: {
    readonly email: string;
    readonly sentAt: Temporal.Instant;
    readonly expiresAt: Temporal.Instant | null;
  } | null;
  /** Newest first; null when the decisions could not be read (the panel fails alone). */
  readonly suspensions: {
    readonly entries: readonly SellerSuspensionEntry[];
    readonly truncated: boolean;
  } | null;
  /** Newest first, at most 50; null when they could not be read. */
  readonly reapplyAllowances: readonly SellerReapplyAllowanceEntry[] | null;
}

export type AdminSellerOwnerReadFailure =
  { readonly code: 'access.denied' } | { readonly code: 'seller.unknown' };

export interface AdminSellerOwnerReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly sellerAccounts: SellerAccountReader;
  readonly invitations: InvitationRepository;
  readonly factors: SecondFactorRepository;
  readonly records: SignInRecordRepository;
  readonly decisions: AccessDecisionRepository;
  readonly reapplyAllowances: ReapplyAllowanceRepository;
  readonly audit: AuditWriter;
}

const USE_CASE = 'identity.admin-seller-owner-read';

/** The masked form of an address; an address that does not parse shows nothing of itself. */
function masked(email: string): string {
  const parsed = parseEmailAddress(email);
  return parsed.ok ? maskEmailAddress(parsed.value) : '***';
}

type Facts = Omit<AdminSellerOwnerView, 'suspensions' | 'reapplyAllowances'>;

/**
 * `identity.admin-seller-owner-read` (seller page v2, phase 7): the seller's owner (name, masked
 * address, address confirmed, last sign-in, two-step sign-in on or off), the pending owner
 * invitation while there is no owner, and the seller's suspensions and reinstatements. Rule
 * `permissions [identity.seller-access.view]`, checked by the gate and again in the read: the
 * actor must still be an active, verified platform admin holding the key; refused to the system
 * actor, a seller actor and an acting-as session.
 *
 * The address is masked server-side. `reveal: true` reads it in clear in one read-write unit that
 * also writes `identity.seller-owner.email-revealed` (the seller id, never the address): refused,
 * nothing is answered. Without it the read is read-only (ADR-0025) and writes no row. The reveal
 * is never kept: the next read is masked again. Another Market's seller, an unknown or unregistered
 * one and a malformed id all answer `seller.unknown`.
 *
 * The decision reasons are never answered (the history shows kind, instant and who only). A failed
 * read of the decisions answers `suspensions: null` instead of failing the tab. The allowances of
 * one more application (R-7) come with their reason, an internal note written for the admins who
 * hold this key; a failed read of them answers null in the same way. The log line holds
 * the outcome, the seller id, whether it was a reveal, the Market and the correlation id only.
 */
export class AdminSellerOwnerRead extends UseCase<
  AdminSellerOwnerReadInput,
  AdminSellerOwnerView,
  AdminSellerOwnerReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: USE_CASE,
    rule: { kind: 'permissions', allOf: [SELLER_ACCESS_VIEW.key] },
  };

  readonly #logger = new Logger('AdminSellerOwnerRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminSellerOwnerReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AdminSellerOwnerReadInput,
  ): Promise<Result<AdminSellerOwnerView, AdminSellerOwnerReadFailure>> {
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    const sellerId = parsed !== null && parsed.ok ? parsed.value : null;
    const reveal = input.reveal === true;
    const result = await this.read(context, sellerId, reveal);
    this.#logger.log({
      msg: USE_CASE,
      outcome: result.ok ? 'seller-owner.read' : result.error.code,
      ...(sellerId === null ? {} : { sellerId }),
      reveal: result.ok ? !(result.value.owner?.emailMasked ?? true) : false,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async read(
    context: CallContext,
    sellerId: Id<'Seller'> | null,
    reveal: boolean,
  ): Promise<Result<AdminSellerOwnerView, AdminSellerOwnerReadFailure>> {
    const { market, actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      actor.sellerId !== null ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    if (sellerId === null) return err({ code: 'seller.unknown' });
    const self: GrantSubject = { accountId: actor.accountId, population: 'admin', sellerId: null };
    const { deps } = this;

    const facts = await deps.unitOfWork.run<Facts, AdminSellerOwnerReadFailure>(
      market,
      async () => {
        // The actor again, in this unit, before any owner row is read.
        const acting = await readActingGrants(deps, market, self, [], [SELLER_ACCESS_VIEW.key]);
        if (acting === null) return err({ code: 'access.denied' });
        const [record] = await deps.sellerAccounts.summariesOf(market, [sellerId]);
        if (record === undefined) return err({ code: 'seller.unknown' });
        const owner = record.owner;
        if (owner === null) {
          const invitation = await deps.invitations.findPendingOwnerInvitation(market, sellerId);
          return ok({
            sellerId,
            state: record.state,
            owner: null,
            invitation:
              invitation === null
                ? null
                : {
                    email:
                      invitation.state.email === null
                        ? '***'
                        : maskEmailAddress(invitation.state.email),
                    sentAt: invitation.state.createdAt,
                    expiresAt: invitation.state.expiresAt,
                  },
          });
        }
        const [active, lastSignInAt] = await Promise.all([
          deps.factors.activeAmong(market, [owner.accountId]),
          deps.records.latestSuccessBefore(market, owner.accountId, null),
        ]);
        const clear = reveal;
        if (clear) {
          // Refused, the unit rolls back and nothing is answered.
          await deps.audit.record(
            context,
            SellerOwnerEmailRevealedAudit.entry(owner.accountId, { after: { sellerId } }),
          );
        }
        return ok({
          sellerId,
          state: record.state,
          owner: {
            displayName: owner.displayName,
            email: clear ? owner.email : masked(owner.email),
            emailMasked: !clear,
            emailVerified: owner.emailVerified,
            lastSignInAt,
            secondFactor: active.has(owner.accountId) ? 'on' : 'off',
          },
          invitation: null,
        });
      },
      { readOnly: !reveal },
    );
    if (!facts.ok) return facts;
    return ok({
      ...facts.value,
      suspensions: await this.suspensions(context, sellerId),
      reapplyAllowances: await this.reapplyAllowances(context, sellerId),
    });
  }

  /** The allowances of one more application, newest first; null when they cannot be read. */
  private async reapplyAllowances(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<AdminSellerOwnerView['reapplyAllowances']> {
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run<readonly SellerReapplyAllowanceEntry[], never>(
        market,
        async () => {
          const rows = await this.deps.reapplyAllowances.listOf(
            market,
            sellerId,
            MAX_ACCESS_DECISIONS,
          );
          const names = new Map<string, string | null>();
          for (const accountId of new Set(rows.map((row) => row.allowedByAccountId))) {
            const account = await this.deps.accounts.findById(market, accountId);
            names.set(accountId, account?.state.displayName ?? null);
          }
          return ok(
            rows.map((row) => ({
              allowedAt: row.allowedAt,
              allowedBy: names.get(row.allowedByAccountId) ?? null,
              reason: row.reason,
            })),
          );
        },
        { readOnly: true },
      );
      return read.ok ? read.value : null;
    } catch {
      this.#logger.warn({
        msg: USE_CASE,
        outcome: 'seller-owner.reapply-allowances-unavailable',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }

  /** The suspensions and reinstatements, newest first; null when they cannot be read. */
  private async suspensions(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<AdminSellerOwnerView['suspensions']> {
    const { market } = context;
    try {
      return await this.deps.unitOfWork
        .run<AdminSellerOwnerView['suspensions'], never>(
          market,
          async () => {
            const rows = await this.deps.decisions.historyOf(
              market,
              sellerId,
              MAX_ACCESS_DECISIONS + 1,
            );
            const kept = rows
              .slice(0, MAX_ACCESS_DECISIONS)
              .filter((row) => row.decision === 'suspended' || row.decision === 'reinstated');
            const deciders = [...new Set(kept.flatMap((row) => row.decidedByAccountId ?? []))];
            const names = new Map<string, string | null>();
            for (const accountId of deciders) {
              const account = await this.deps.accounts.findById(market, accountId);
              names.set(accountId, account?.state.displayName ?? null);
            }
            return ok({
              entries: kept.map((row): SellerSuspensionEntry => ({
                kind: row.decision as 'suspended' | 'reinstated',
                decidedAt: row.decidedAt,
                decidedBy:
                  row.decidedByAccountId === null
                    ? { kind: 'system' }
                    : { kind: 'admin', displayName: names.get(row.decidedByAccountId) ?? null },
              })),
              truncated: rows.length > MAX_ACCESS_DECISIONS,
            });
          },
          { readOnly: true },
        )
        .then((result) => (result.ok ? result.value : null));
    } catch {
      // A key, integrity or read failure: the history panel says it could not be read.
      this.#logger.warn({
        msg: USE_CASE,
        outcome: 'seller-owner.suspensions-unavailable',
        sellerId,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    }
  }
}
