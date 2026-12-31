import { parseId } from './id';
import type { Id } from './id';
import { isMinted, mint } from './minted';
import type { Minted } from './minted';
import type { MarketContext, MarketId } from './market-context';

/**
 * Who is acting, as identifiers (ADR-0018 decision 4; platform-foundations design 3.4;
 * identity design 4). A closed union on `kind`: anonymous is an explicit value, never
 * `undefined` or `null`, and no kind is a default. Every kind carries the Market it was
 * established in. Roles, permissions, the seller's access state, second-factor status, an
 * email, a name, a token, an address or a user agent never travel in it: `identity` reads
 * them on each check.
 *
 * All three kinds are minted. The anonymous and system actors are built by the platform's
 * entry adapters through the `@mondapac/shared-kernel/contexts` entry; the authenticated
 * actor only by `identity`'s `Authenticator`, through the `/authenticated-actor` entry.
 */
export type ActorContext = AnonymousActor | SystemActor | AuthenticatedActor;

/** A request with no session, in its Market. */
export interface AnonymousActor extends Minted<'AnonymousActor'> {
  readonly kind: 'anonymous';
  readonly marketId: MarketId;
}

/** A job, a consumed event or a platform routine of one Market. It has no account id. */
export interface SystemActor extends Minted<'SystemActor'> {
  readonly kind: 'system';
  readonly marketId: MarketId;
}

/** The populations of identity design 4. `seller` means Seller Owner and Staff. */
export const POPULATIONS = ['customer', 'seller', 'admin', 'agent'] as const;
export type Population = (typeof POPULATIONS)[number];

/**
 * "Login as Seller" (SEL-08, ADR-0088): an admin looks at a seller's panel. The actor that carries
 * this is of the `seller` population and of that seller, while `accountId` stays the real admin's
 * account, so nothing an admin does there is ever recorded as the seller's.
 */
export interface ActingAs {
  /** The real person: always equal to the actor's `accountId`. */
  readonly adminAccountId: Id<'Account'>;
  /** The seller whose panel is open: always equal to the actor's `sellerId`. */
  readonly sellerId: Id<'Seller'>;
  /** The Seller Owner whose view is shown (`acting_as_id` of an audit row). */
  readonly ownerAccountId: Id<'Account'>;
}

/**
 * A person signed in through a valid session (identity design 4, rules 1 to 6). `population`
 * fixes the scope of the permissions it may hold and grants nothing by itself.
 */
export interface AuthenticatedActor extends Minted<'AuthenticatedActor'> {
  readonly kind: 'authenticated';
  /** The Market of the account and of the session. */
  readonly marketId: MarketId;
  readonly population: Population;
  readonly accountId: Id<'Account'>;
  /** An id, never the token. */
  readonly sessionId: Id<'Session'>;
  /** Set if and only if `population` is `seller`: the seller of the active membership. */
  readonly sellerId: Id<'Seller'> | null;
  /** Set only in a "Login as Seller" session; null for everyone acting for themselves. */
  readonly actingAs: ActingAs | null;
}

/** The fields of an authenticated actor other than its kind and Market. */
export type AuthenticatedActorFields = Pick<
  AuthenticatedActor,
  'population' | 'accountId' | 'sessionId' | 'sellerId'
> & { readonly actingAs?: ActingAs | null };

/** Whether the actor is an admin inside a seller's panel ("Login as Seller", view only). */
export function isActingAsSeller(
  actor: ActorContext,
): actor is AuthenticatedActor & { readonly actingAs: ActingAs } {
  return actor.kind === 'authenticated' && actor.actingAs !== null;
}

function marketOf(market: MarketContext, constructor: string): MarketId {
  if (!isMinted(market)) {
    throw new TypeError(`${constructor}: the MarketContext was not minted`);
  }
  return market.marketId;
}

/** The anonymous actor of a Market. Called by the platform's entry adapters only. */
export function anonymousActor(market: MarketContext): AnonymousActor {
  return mint<AnonymousActor>({ kind: 'anonymous', marketId: marketOf(market, 'anonymousActor') });
}

/** The system actor of a Market. Called by the platform's entry adapters only. */
export function systemActor(market: MarketContext): SystemActor {
  return mint<SystemActor>({ kind: 'system', marketId: marketOf(market, 'systemActor') });
}

/** The checked, frozen copy of `actingAs`; throws when it disagrees with the actor it is on. */
function actingAsOf(fields: AuthenticatedActorFields): ActingAs | null {
  const { actingAs } = fields;
  if (actingAs === undefined || actingAs === null) return null;
  const { adminAccountId, sellerId, ownerAccountId } = actingAs;
  if (
    fields.population !== 'seller' ||
    adminAccountId !== fields.accountId ||
    sellerId !== fields.sellerId ||
    !parseId(ownerAccountId).ok ||
    ownerAccountId === adminAccountId
  ) {
    throw new TypeError(
      'authenticatedActor: actingAs needs the seller population, the real account, the same seller and another account as the owner',
    );
  }
  return Object.freeze({ adminAccountId, sellerId, ownerAccountId });
}

/**
 * Exported as `authenticatedActor` on the `@mondapac/shared-kernel/authenticated-actor` entry
 * (identity slice 2), for the one file of `identity` that builds actors from a session, its
 * `Authenticator` (foundations 3.7), and called by the `/testing` builders. Every field is
 * checked again at run time: the brands are compile-time only, and the constructor throws when
 * `sellerId` and `population` disagree. Only the declared fields are copied.
 */
export function mintAuthenticatedActor(
  market: MarketContext,
  fields: AuthenticatedActorFields,
): AuthenticatedActor {
  const marketId = marketOf(market, 'authenticatedActor');
  const { population, accountId, sessionId, sellerId } = fields;
  if (!(POPULATIONS as readonly unknown[]).includes(population)) {
    throw new TypeError('authenticatedActor: unknown population');
  }
  if (!parseId(accountId).ok || !parseId(sessionId).ok) {
    throw new TypeError('authenticatedActor: the account id and session id must be parsed ids');
  }
  const isSeller = population === 'seller';
  if (isSeller ? sellerId === null || !parseId(sellerId).ok : sellerId !== null) {
    throw new TypeError(
      'authenticatedActor: a seller id is set if and only if the population is seller',
    );
  }
  const actingAs = actingAsOf(fields);
  return mint<AuthenticatedActor>({
    kind: 'authenticated',
    marketId,
    population,
    accountId,
    sessionId,
    sellerId,
    actingAs,
  });
}
