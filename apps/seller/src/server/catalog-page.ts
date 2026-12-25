import 'server-only';
import { redirect } from 'next/navigation';
import {
  EDIT_PERMISSION,
  VIEW_PERMISSION,
  type BeforeApproval,
  type ProductOptions,
} from '../catalog/types.ts';
import { SETUP_ROOT } from '../setup/steps.ts';
import { serverGet } from './server-fetch.ts';
import { requireSession, type SellerSession } from './session.ts';

export type CatalogPage<T> =
  | { readonly kind: 'ok'; readonly session: SellerSession; readonly body: T }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  | { readonly kind: 'not-found'; readonly session: SellerSession }
  | { readonly kind: 'unavailable' };

/** `whileWaiting`: the page also opens for a seller waiting for approval; see `beforeApprovalOf`. */
interface CatalogGateOptions {
  readonly whileWaiting?: boolean;
}

/** Sellers who are not approved go to the account setup. */
function approvedOnly(session: SellerSession): void {
  if (session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
}

/**
 * The session of a seller catalog page, before any read: sellers who are not approved go to the
 * account setup, and a session without the permission gets the no-access state. A page that opens
 * `whileWaiting` lets a pending member who may edit products through, and must then ask
 * `beforeApprovalOf` with the form options: the API alone knows whether the seller may prepare.
 */
export async function catalogGate(
  permission: string = VIEW_PERMISSION,
  options: CatalogGateOptions = {},
): Promise<
  | { readonly kind: 'ok'; readonly session: SellerSession }
  | { readonly kind: 'no-access'; readonly session: SellerSession }
  | { readonly kind: 'unavailable' }
> {
  const gate = await requireSession();
  if (gate.kind === 'unavailable') return { kind: 'unavailable' };
  const { session } = gate;
  const waiting =
    options.whileWaiting === true &&
    session.sellerAccessState === 'pending' &&
    session.permissionKeys.includes(EDIT_PERMISSION);
  if (!waiting) approvedOnly(session);
  if (!session.permissionKeys.includes(permission)) return { kind: 'no-access', session };
  return { kind: 'ok', session };
}

/**
 * The session and one catalog read for a seller catalog page: sellers who are not approved go to
 * the account setup, and a session without the view permission gets the no-access state. The API
 * enforces the same rules; the checks here only spare it a refused call.
 */
export async function loadCatalogPage<T>(
  path: string,
  permission: string = VIEW_PERMISSION,
  options: CatalogGateOptions = {},
): Promise<CatalogPage<T>> {
  const gate = await catalogGate(permission, options);
  if (gate.kind !== 'ok') return gate;
  const { session } = gate;
  const result = await serverGet<T>(path);
  if (result.kind === 'signed-out') redirect('/session-ended');
  if (result.kind === 'ok') return { kind: 'ok', session, body: result.body };
  return result.kind === 'not-found' ? { kind: 'not-found', session } : { kind: 'unavailable' };
}

/**
 * What a seller waiting for approval may prepare (ADR-0071 decision 2), from the form options; null
 * for an approved seller. A waiting seller the API does not let prepare goes back to its setup.
 */
export function beforeApprovalOf(
  session: SellerSession,
  options: ProductOptions,
): BeforeApproval | null {
  const own = session.sellerAccessState === 'approved' ? null : (options.beforeApproval ?? null);
  if (own !== null) return own;
  approvedOnly(session);
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/** A page cursor from the query string; anything but a UUID is ignored. */
export function afterIdParam(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' && isUuid(value) ? value : undefined;
}
