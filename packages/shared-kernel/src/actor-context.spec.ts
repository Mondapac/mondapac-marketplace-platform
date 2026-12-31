import {
  anonymousActor,
  isActingAsSeller,
  mintAuthenticatedActor,
  POPULATIONS,
  systemActor,
} from './actor-context';
import type { ActorContext, AuthenticatedActorFields } from './actor-context';
import { parseId } from './id';
import type { Id } from './id';
import { isMinted } from './minted';
import { mintMarketContext, parseMarketId, parseTenantId } from './market-context';
import type { MarketContext } from './market-context';

// Both market fixtures (ADR-0003 decision 9): the launch Market and the synthetic one.
const MARKETS = ['AU', 'ZZ'] as const;

function market(code: string): MarketContext {
  const marketId = parseMarketId(code);
  const tenantId = parseTenantId('mondapac');
  if (!marketId.ok || !tenantId.ok) throw new Error('test setup: bad market');
  return mintMarketContext(marketId.value, tenantId.value);
}

function id<K extends string>(text: string): Id<K> {
  const parsed = parseId<K>(text);
  if (!parsed.ok) throw new Error(`test setup: bad id ${text}`);
  return parsed.value;
}

const ACCOUNT = id<'Account'>('01890a5d-ac96-774b-bcce-b302099a8057');
const SESSION = id<'Session'>('01890a5d-ac96-774b-bcce-b302099a8058');
const SELLER = id<'Seller'>('01890a5d-ac96-774b-bcce-b302099a8059');

const customer = (): AuthenticatedActorFields => ({
  population: 'customer',
  accountId: ACCOUNT,
  sessionId: SESSION,
  sellerId: null,
});

describe.each(MARKETS)('actors of market %s (identity design 4; foundations 3.4)', (code) => {
  const context = market(code);

  it.each([
    ['anonymous', anonymousActor],
    ['system', systemActor],
  ] as const)('mints the %s actor with the Market and nothing else', (kind, build) => {
    const actor = build(context);

    expect(actor).toEqual({ kind, marketId: code });
    expect(isMinted(actor)).toBe(true);
    expect(Object.isFrozen(actor)).toBe(true);
  });

  it('mints a new value on every call', () => {
    expect(anonymousActor(context)).not.toBe(anonymousActor(context));
  });

  it.each([
    ['a literal', { marketId: code, tenantId: 'mondapac' }],
    ['a spread copy', { ...context }],
    ['a JSON round trip', JSON.parse(JSON.stringify(context)) as unknown],
  ])('refuses %s in place of a minted MarketContext', (_case, forged) => {
    expect(() => anonymousActor(forged as MarketContext)).toThrow(TypeError);
    expect(() => systemActor(forged as MarketContext)).toThrow(TypeError);
  });

  it('mints an authenticated actor of the population customer, without a seller', () => {
    const actor = mintAuthenticatedActor(context, customer());

    expect(actor).toEqual({ kind: 'authenticated', marketId: code, ...customer(), actingAs: null });
    expect(isMinted(actor)).toBe(true);
    expect(Object.isFrozen(actor)).toBe(true);
  });

  it('mints a seller-side actor only with its seller (rule 1 of identity design 4)', () => {
    const seller = { ...customer(), population: 'seller' as const, sellerId: SELLER };

    expect(mintAuthenticatedActor(context, seller).sellerId).toBe(SELLER);
    expect(() => mintAuthenticatedActor(context, { ...seller, sellerId: null })).toThrow(TypeError);
  });

  it.each(['customer', 'admin'] as const)(
    'refuses a %s actor that carries a seller id',
    (population) => {
      expect(() =>
        mintAuthenticatedActor(context, { ...customer(), population, sellerId: SELLER }),
      ).toThrow(TypeError);
    },
  );

  it.each<[string, Partial<Record<keyof AuthenticatedActorFields, unknown>>]>([
    ['an unknown population', { population: 'staff' }],
    ['a malformed account id', { accountId: 'not-an-id' }],
    ['a malformed session id', { sessionId: '01890A5D-AC96-774B-BCCE-B302099A8058' }],
    ['a token in place of the session id', { sessionId: 'a'.repeat(43) }],
    ['a malformed seller id', { population: 'seller', sellerId: 'x' }],
  ])('refuses %s', (_case, override) => {
    expect(() =>
      mintAuthenticatedActor(context, {
        ...customer(),
        ...override,
      } as AuthenticatedActorFields),
    ).toThrow(TypeError);
  });

  it('copies only the declared fields: nothing extra travels in the actor', () => {
    const actor = mintAuthenticatedActor(context, {
      ...customer(),
      roles: ['admin'],
      email: 'person@example.test',
    } as AuthenticatedActorFields);

    expect(Object.keys(actor).sort()).toEqual(
      ['accountId', 'actingAs', 'kind', 'marketId', 'population', 'sellerId', 'sessionId'].sort(),
    );
  });
});

describe.each(MARKETS)('acting-as in market %s (Login as Seller, SEL-08)', (code) => {
  const context = market(code);
  const OWNER = '01890a5d-ac96-774b-bcce-b302099a8099' as Id<'Account'>;
  const acting = (): AuthenticatedActorFields => ({
    ...customer(),
    population: 'seller',
    sellerId: SELLER,
    actingAs: { adminAccountId: customer().accountId, sellerId: SELLER, ownerAccountId: OWNER },
  });

  it('carries the real admin as the account and the owner beside it', () => {
    const actor = mintAuthenticatedActor(context, acting());

    expect(isActingAsSeller(actor)).toBe(true);
    expect(actor.accountId).toBe(customer().accountId);
    expect(actor.actingAs).toEqual(acting().actingAs);
    expect(Object.isFrozen(actor.actingAs)).toBe(true);
  });

  it('is false for everyone who acts for themselves', () => {
    expect(isActingAsSeller(mintAuthenticatedActor(context, customer()))).toBe(false);
    expect(isActingAsSeller(anonymousActor(context))).toBe(false);
    expect(isActingAsSeller(systemActor(context))).toBe(false);
  });

  it.each<[string, Partial<Record<keyof AuthenticatedActorFields, unknown>>]>([
    ['another population', { population: 'customer', sellerId: null }],
    ['an admin population', { population: 'admin', sellerId: null }],
    ['another real account', { accountId: OWNER }],
    ['a malformed owner', { actingAs: { ...acting().actingAs, ownerAccountId: 'x' } }],
    [
      'the owner as the admin',
      { actingAs: { ...acting().actingAs, ownerAccountId: customer().accountId } },
    ],
    ['another seller', { actingAs: { ...acting().actingAs, sellerId: OWNER } }],
  ])('refuses %s', (_case, override) => {
    expect(() =>
      mintAuthenticatedActor(context, { ...acting(), ...override } as AuthenticatedActorFields),
    ).toThrow(TypeError);
  });
});

describe('ActorContext', () => {
  it('names the populations of identity design 4 and the agent of ADR-0045 decision 2', () => {
    expect(POPULATIONS).toEqual(['customer', 'seller', 'admin', 'agent']);
  });

  it('is a closed union on kind: a switch over it is exhaustive', () => {
    const describe = (actor: ActorContext): string => {
      switch (actor.kind) {
        case 'anonymous':
          return 'anonymous';
        case 'system':
          return 'system';
        case 'authenticated':
          return actor.population;
      }
    };

    expect(describe(systemActor(market('AU')))).toBe('system');
  });
});
