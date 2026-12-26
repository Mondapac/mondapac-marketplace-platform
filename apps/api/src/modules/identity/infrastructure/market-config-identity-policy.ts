import type { MarketContext, Population } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type {
  IdentityMarketPolicy,
  MailSender,
  MailThrottleRules,
  SignInThrottleRules,
} from '../application/ports/identity-market-policy';
import type { LinkPage, LinkTargets } from '../application/ports/link-secrets';
import type { CreditConfirmationPolicy } from '../domain/credit-confirmation';
import type { EmailCodePolicy } from '../domain/email-sign-in-code';
import type { InvitationKind } from '../domain/invitation';
import type { LinkPurpose } from '../domain/one-time-link';
import type { PasswordRules } from '../domain/password-policy';
import type { SellerSignUpCodePolicy } from '../domain/seller-sign-up-request';
import type { SessionLifetime } from '../domain/session';
import type { ChallengePolicy } from '../domain/sign-in-challenge';
import type { ThrottleRule } from '../domain/throttle';

/**
 * The Phase 2 adapter of {@link IdentityMarketPolicy} (identity design 8.5): the `identity`
 * section of the Market's configuration, validated and frozen at boot. A Market this Region
 * Stack does not host throws (`MarketNotHostedError`); it never falls back to another Market.
 */
export class MarketConfigIdentityPolicy implements IdentityMarketPolicy, LinkTargets {
  constructor(private readonly markets: MarketRegistry) {}

  passwordRules(market: MarketContext, population: Population): PasswordRules {
    const { minLength, maxLength, customerMinLength } = this.markets.get(market.marketId).identity
      .password;
    return {
      minLength: population === 'customer' ? (customerMinLength ?? minLength) : minLength,
      maxLength,
    };
  }

  marketTimezone(market: MarketContext): string {
    return this.markets.get(market.marketId).timezone;
  }

  existingAccountNoticeHours(market: MarketContext): number {
    return this.markets.get(market.marketId).identity.existingAccountNoticeHours;
  }

  sessionLifetime(
    market: MarketContext,
    population: Population,
    keepSignedIn = false,
  ): SessionLifetime | null {
    const identity = this.markets.get(market.marketId).identity;
    const sessions: Partial<
      Record<Population, { idleTimeoutMinutes: number; absoluteLifetimeMinutes: number }>
    > = keepSignedIn ? identity.keepSignedInSessions : identity.sessions;
    const lifetime = Object.hasOwn(sessions, population) ? sessions[population] : undefined;
    if (lifetime === undefined) return null;
    return {
      idleTimeoutSeconds: lifetime.idleTimeoutMinutes * 60,
      absoluteLifetimeSeconds: lifetime.absoluteLifetimeMinutes * 60,
    };
  }

  /**
   * "Approval required" lives in the `sellers` section of the Market file (sellers design 4.1;
   * moved there from `identity`, Ali 2026-10-08). A Market with no such section gets the safe
   * value `true` (ADR-0026 decision 5), never another Market's value.
   */
  sellerApprovalRequired(market: MarketContext): boolean {
    return this.markets.get(market.marketId).sellers?.approvalRequired ?? true;
  }

  /** `sellers.businessIdentifier.scheme`, for the sign-up page's copy only. */
  sellerIdentifierScheme(market: MarketContext): string | null {
    return this.markets.get(market.marketId).sellers?.businessIdentifier.scheme ?? null;
  }

  signInThrottles(market: MarketContext): SignInThrottleRules {
    return this.markets.get(market.marketId).identity.signInThrottles;
  }

  mailThrottles(market: MarketContext): MailThrottleRules {
    return this.markets.get(market.marketId).identity.mailThrottles;
  }

  signInRecordRetentionDays(market: MarketContext): number {
    return this.markets.get(market.marketId).identity.signInRecordRetentionDays;
  }

  erasedEmailMarkDays(market: MarketContext): number {
    return this.markets.get(market.marketId).identity.erasedEmailMarkDays;
  }

  linkLifetimeMinutes(market: MarketContext, purpose: LinkPurpose): number | null {
    const lifetimes: Partial<Record<LinkPurpose, number>> = this.markets.get(market.marketId)
      .identity.links.lifetimeMinutes;
    return (Object.hasOwn(lifetimes, purpose) ? lifetimes[purpose] : undefined) ?? null;
  }

  unverifiedAccountRetentionDays(market: MarketContext): number {
    return this.markets.get(market.marketId).identity.unverifiedAccountRetentionDays;
  }

  mailSender(market: MarketContext): MailSender {
    const { fromAddress, fromName } = this.markets.get(market.marketId).identity.mail;
    return { address: fromAddress, name: fromName };
  }

  /**
   * Slice 7b (identity design 3.4, 6.6; HF15): the kind's lifetime, bounded by the Market-config
   * validator; null when the Market issues no invitation of that kind.
   */
  invitationLifetimeMinutes(market: MarketContext, kind: InvitationKind): number | null {
    const lifetimes: Partial<Record<InvitationKind, number>> =
      this.markets.get(market.marketId).identity.invitations?.lifetimeMinutes ?? {};
    return (Object.hasOwn(lifetimes, kind) ? lifetimes[kind] : undefined) ?? null;
  }

  /** The code step's challenge (6.8): at most 5 checks and 5 minutes; null without admin sign-in. */
  challengePolicy(market: MarketContext): ChallengePolicy | null {
    return this.markets.get(market.marketId).identity.challenges ?? null;
  }

  /**
   * Buyer sign-in phase 1: `identity.emailCode` with the Market's challenge policy (the code's
   * lifetime and attempts); null unless both are configured, so the email-code routes fail closed.
   */
  emailCodePolicy(market: MarketContext): EmailCodePolicy | null {
    const identity = this.markets.get(market.marketId).identity;
    if (identity.emailCode === undefined || identity.challenges === undefined) return null;
    return { challenge: identity.challenges, ...identity.emailCode };
  }

  /** `identity.sellerSignUpCode` with the challenge policy; null unless both are configured. */
  sellerSignUpCodePolicy(market: MarketContext): SellerSignUpCodePolicy | null {
    const identity = this.markets.get(market.marketId).identity;
    if (identity.sellerSignUpCode === undefined || identity.challenges === undefined) return null;
    return { challenge: identity.challenges, ...identity.sellerSignUpCode };
  }

  /** Marketing 3.1e: `identity.creditConfirmation` with the sign-in code's policy; null while off. */
  creditConfirmationPolicy(market: MarketContext): CreditConfirmationPolicy | null {
    const code = this.emailCodePolicy(market);
    const configured = this.markets.get(market.marketId).identity.creditConfirmation;
    if (code === null || configured === undefined || !configured.enabled) return null;
    const { lifetimeMinutes, freshMinutes, lockHours } = configured;
    return { code, lifetimeMinutes, freshMinutes, lockHours };
  }

  /** `second-factor.account` (6.8, HF2); null without admin sign-in, so its flows fail closed. */
  secondFactorThrottle(market: MarketContext): ThrottleRule | null {
    return this.markets.get(market.marketId).identity.secondFactorThrottles?.account ?? null;
  }

  /** `sign-out-others.account` (profile package 4); null when not configured, so it fails closed. */
  signOutOthersThrottle(market: MarketContext): ThrottleRule | null {
    return this.markets.get(market.marketId).identity.signOutOthersThrottle ?? null;
  }

  /**
   * Slice 9 (identity design 3.3): `identity.sellerReapplyLimit` (3 for AU); null when the Market
   * configures none, so re-apply fails closed.
   */
  sellerReapplyLimit(market: MarketContext): number | null {
    return this.markets.get(market.marketId).identity.sellerReapplyLimit ?? null;
  }

  /**
   * Slice 10 (identity design 2.3): `identity.customRoleLimits` (20 per seller, 50 per Market for
   * platform roles in AU); null when the Market configures none, so create fails closed.
   */
  customRoleLimit(market: MarketContext, scope: 'platform' | 'seller'): number | null {
    return this.markets.get(market.marketId).identity.customRoleLimits?.[scope] ?? null;
  }

  /** Slice 11: `identity.sellerMemberLimit` (25 for AU); null when none, so inviting fails closed. */
  sellerMemberLimit(market: MarketContext): number | null {
    return this.markets.get(market.marketId).identity.sellerMemberLimit ?? null;
  }

  /** `LinkTargets` (identity design 9): the page per population and page, or null. */
  target<P extends Population>(
    market: MarketContext,
    population: P,
    page: LinkPage<P>,
  ): string | null {
    // Each population has its own pages in the Market file (the admin panel's differ).
    const targets: Partial<Record<Population, Partial<Record<string, string>>>> = this.markets.get(
      market.marketId,
    ).identity.links.targets;
    const pages = Object.hasOwn(targets, population) ? targets[population] : undefined;
    if (pages === undefined) return null;
    return (Object.hasOwn(pages, page) ? pages[page] : undefined) ?? null;
  }
}
