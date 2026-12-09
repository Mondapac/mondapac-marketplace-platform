import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  DEFAULT_SELLER_ASSISTANT_SETTINGS,
  type SellerAssistantSettings,
} from '../domain/seller-assistant-settings';
import type { AssistantDependencies } from './assistant-dependencies';
import type { SellerAssistantGrant } from './ports/seller-assistant';

// Who the seller assistant serves and what the Market and plan offer: shared by the message,
// change set, price list and bulk edit flows (a module of its own, so none imports another's flow).

/** The seller user as the session gives them; null for anyone else. */
export interface SellerCaller {
  readonly accountId: Id<'Account'>;
  readonly sellerId: Id<'Seller'>;
}

export function sellerCallerOf(context: CallContext): SellerCaller | null {
  const { actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'seller') return null;
  if (actor.sellerId === null) return null;
  return { accountId: actor.accountId, sellerId: actor.sellerId };
}

/** An acting-as (Login as Seller, SEL-08) session: the reserved `actingAs` marker on the actor. */
export function isActingAs(context: CallContext): boolean {
  const { actor } = context;
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

export async function currentSellerSettings(
  deps: AssistantDependencies,
  market: MarketContext,
): Promise<{ version: number; settings: SellerAssistantSettings }> {
  const latest = await deps.sellerSettings.latest(market);
  return latest === null
    ? { version: 0, settings: DEFAULT_SELLER_ASSISTANT_SETTINGS }
    : { version: latest.version, settings: latest.settings };
}

export const featuresOf = (
  settings: SellerAssistantSettings,
  grant: SellerAssistantGrant,
): string[] => settings.features.filter((feature) => grant.features.includes(feature));
