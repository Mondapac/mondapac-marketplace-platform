import type { CallContext, Id } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';

/** A session that acts for someone else changes nothing here (fail closed on any marker). */
function actsAsAnother(actor: object): boolean {
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

/** An admin who acts as nobody else. */
export function adminOf({ actor }: CallContext): Id<'Account'> | null {
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) return null;
  return actsAsAnother(actor) ? null : actor.accountId;
}

/** The signed-in customer, never someone who acts as them. */
export function customerOf({ actor }: CallContext): Id<'Account'> | null {
  if (actor.kind !== 'authenticated' || actor.population !== 'customer') return null;
  return actsAsAnother(actor) ? null : actor.accountId;
}

/** The shop a member acts for as itself, never someone who acts as them. */
export function shopOf({
  actor,
}: CallContext): { readonly sellerId: Id<'Seller'>; readonly accountId: Id<'Account'> } | null {
  if (actor.kind !== 'authenticated' || actor.population !== 'seller') return null;
  if (actor.sellerId === null || actsAsAnother(actor)) return null;
  return { sellerId: actor.sellerId, accountId: actor.accountId };
}
