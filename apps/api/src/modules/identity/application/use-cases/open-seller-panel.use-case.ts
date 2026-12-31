import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type StepUpProofConsumer,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLER_PANEL_OPEN } from '../../contracts/permissions';
import { SELLER_PANEL_OPEN_STEP_UP } from '../../contracts/step-up';
import {
  ACTING_OPENINGS_PER_HOUR,
  isSellerPanelReason,
  openActingSession,
} from '../../domain/acting-session';
import { SellerPanelOpenedAudit } from '../../domain/audit';
import { sessionIsLive } from '../../domain/session';
import type { EffectiveKeyResolver } from '../access/effective-keys';
import { endActingSessions } from '../acting/end-acting-sessions';
import type { AccountRepository } from '../ports/account.repository';
import type { ActingSessionRepository } from '../ports/acting-session.repository';
import type { LinkTargets } from '../ports/link-secrets';
import type { RoleGrantReader } from '../ports/role-grant-reader';
import type { SellerAccessRepository } from '../ports/seller-access.repository';
import type { SellerAccountReader } from '../ports/seller-account-reader';
import type { SessionTokens } from '../ports/session-secrets';
import type { SessionRepository } from '../ports/session.repository';
import { readActingGrants, type GrantSubject } from '../roles/granting';
import { spendAdminStepUp, type AdminStepUpFailure } from '../step-up/admin-step-up-spend';

/** The page of the seller panel that takes the hand-over token from the address fragment. */
export const SUPPORT_SESSION_PATH = '/support-session';

export interface OpenSellerPanelInput {
  /** As the caller passed them; checked here, and never echoed. */
  readonly sellerId: unknown;
  readonly reason: unknown;
}

export interface OpenSellerPanelOutput {
  readonly code: 'seller-panel.opened';
  /**
   * The address to open in a new tab. Its fragment is the hand-over token: a SECRET, for the
   * answer's body only, never logged. It works once, for 60 seconds.
   */
  readonly url: string;
  /** ISO 8601, UTC: when the opening ends, whatever happens. */
  readonly endsAt: string;
}

export type OpenSellerPanelFailure =
  | AdminStepUpFailure
  | { readonly code: 'reason.invalid' }
  | { readonly code: 'seller.unknown' }
  /** Only the panel of an approved seller opens. */
  | { readonly code: 'seller-panel.not-approved' }
  /** The seller has no active owner whose view could be shown. */
  | { readonly code: 'seller-panel.no-owner' }
  | { readonly code: 'seller-panel.too-many' };

export interface OpenSellerPanelDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly grants: RoleGrantReader;
  readonly effectiveKeys: EffectiveKeyResolver;
  readonly sellerAccess: SellerAccessRepository;
  readonly sellerAccounts: SellerAccountReader;
  readonly sessions: SessionRepository;
  readonly acting: ActingSessionRepository;
  readonly handoverTokens: SessionTokens;
  readonly stepUpConsumer: StepUpProofConsumer;
  readonly targets: LinkTargets;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * "Login as Seller" (SEL-08, ADR-0088), the first half: an admin asks to see an approved seller's
 * panel. Rule `permissions [identity.seller-panel.open]` (protected), a two-step code given for this
 * one seller, and a reason from a closed list.
 *
 * One read-write unit: the credential locks of the admin and the owner in id order, then the
 * seller's access row, which every unit that ends sessions or changes the seller's access takes too;
 * then everything is read again (the admin and the key, the admin session, the seller `approved`,
 * its owner active), the code is spent, the admin's earlier opening is ended, and the new one is
 * stored with its `identity.seller-panel.opened` row. The answer carries a hand-over token, not a
 * session: `EnterSellerPanel` swaps it in the seller panel's own origin.
 */
export class OpenSellerPanel extends UseCase<
  OpenSellerPanelInput,
  OpenSellerPanelOutput,
  OpenSellerPanelFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.open-seller-panel',
    rule: { kind: 'permissions', allOf: [SELLER_PANEL_OPEN.key] },
  };

  readonly #logger = new Logger('OpenSellerPanel');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OpenSellerPanelDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OpenSellerPanelInput,
  ): Promise<Result<OpenSellerPanelOutput, OpenSellerPanelFailure>> {
    const result = await this.open(context, input);
    const { actor, market } = context;
    this.#logger.log({
      msg: 'identity.open-seller-panel',
      outcome: result.ok ? result.value.code : result.error.code,
      adminAccountId: actor.kind === 'authenticated' ? actor.accountId : null,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  private async open(
    context: CallContext,
    input: OpenSellerPanelInput,
  ): Promise<Result<OpenSellerPanelOutput, OpenSellerPanelFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const { reason } = input;
    if (!isSellerPanelReason(reason)) return err({ code: 'reason.invalid' });
    const parsed = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'seller.unknown' });
    const sellerId = parsed.value;
    // The seller panel of this Market, from the same configuration the mails link to.
    const signIn = this.deps.targets.target(market, 'seller', 'sign-in');
    if (signIn === null) return err({ code: 'access.unavailable' });
    const panel = new URL(SUPPORT_SESSION_PATH, signIn);

    // The owner is read once to know which lock to take, and again under the locks.
    const before = await this.deps.unitOfWork.run(
      market,
      async () => ok(await this.deps.sellerAccounts.summariesOf(market, [sellerId])),
      { readOnly: true },
    );
    const known = before.ok ? before.value[0] : undefined;
    if (known === undefined) return err({ code: 'seller.unknown' });
    const owner = known.owner;
    if (owner === null) return err({ code: 'seller-panel.no-owner' });

    const self: GrantSubject = { accountId: actor.accountId, population: 'admin', sellerId: null };
    const { token, tokenHash } = this.deps.handoverTokens.issue();
    const opened = await this.deps.unitOfWork.run(
      market,
      async (): Promise<Result<{ endsAt: string }, OpenSellerPanelFailure>> => {
        const { accounts, acting } = this.deps;
        for (const accountId of [actor.accountId, owner.accountId].sort()) {
          if (!(await accounts.lockCredential(market, accountId))) {
            return err({ code: 'seller-panel.no-owner' });
          }
        }
        if (!(await this.deps.sellerAccess.lockForSession(market, sellerId))) {
          return err({ code: 'seller.unknown' });
        }
        const now = this.deps.clock.now();
        const reading = await readActingGrants(
          this.deps,
          market,
          self,
          [],
          [SELLER_PANEL_OPEN.key],
        );
        const adminSession = await this.deps.sessions.findById(market, actor.sessionId);
        if (
          reading === null ||
          adminSession === null ||
          adminSession.accountId !== actor.accountId ||
          !sessionIsLive(adminSession, now)
        ) {
          return err({ code: 'access.denied' });
        }
        const [record] = await this.deps.sellerAccounts.summariesOf(market, [sellerId]);
        if (record === undefined) return err({ code: 'seller.unknown' });
        if (record.state !== 'approved') return err({ code: 'seller-panel.not-approved' });
        const account = await accounts.findById(market, owner.accountId);
        if (
          record.owner?.accountId !== owner.accountId ||
          account === null ||
          account.state.status !== 'active'
        ) {
          return err({ code: 'seller-panel.no-owner' });
        }
        const lastHour = now.subtract({ hours: 1 });
        const opens = await acting.countOpenedSince(market, actor.accountId, lastHour);
        if (opens >= ACTING_OPENINGS_PER_HOUR) return err({ code: 'seller-panel.too-many' });
        const spent = await spendAdminStepUp(
          {
            consumer: this.deps.stepUpConsumer,
            actionKey: SELLER_PANEL_OPEN_STEP_UP,
            subject: sellerId,
          },
          context,
        );
        if (!spent.ok) return err(spent.error);

        await endActingSessions(
          this.deps,
          context,
          { adminAccountId: actor.accountId },
          'replaced',
          now,
        );
        const session = openActingSession({
          id: this.deps.ids.next<'Session'>(),
          marketId: market.marketId,
          adminAccountId: actor.accountId,
          adminSessionId: actor.sessionId,
          adminSessionExpiresAt: adminSession.absoluteExpiresAt,
          sellerId,
          ownerAccountId: owner.accountId,
          reason,
          now,
        });
        await acting.add(market, session, tokenHash);
        await this.deps.audit.record(
          context,
          SellerPanelOpenedAudit.entry(sellerId, {
            after: {
              actingSessionId: session.id,
              ownerAccountId: owner.accountId,
              reason,
              endsAt: session.absoluteExpiresAt,
            },
          }),
        );
        return ok({ endsAt: session.absoluteExpiresAt.toString() });
      },
    );
    if (!opened.ok) return opened;
    panel.hash = token;
    return ok({ code: 'seller-panel.opened', url: panel.toString(), endsAt: opened.value.endsAt });
  }
}
