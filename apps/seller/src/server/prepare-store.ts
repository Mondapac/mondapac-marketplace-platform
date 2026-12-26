import 'server-only';
import { cache } from 'react';
import type { ProductOptions } from '../catalog/types.ts';
import { NOTHING_OPEN, type OpenBeforeApproval } from '../nav.ts';
import { prepareStepsOf, type PrepareStep } from '../setup/prepare-steps.ts';
import {
  STORE_HOURS_PATH,
  STORE_HOURS_VIEW_PERMISSION,
  storeHoursOf,
  type StoreHoursView,
} from '../store-hours/types.ts';
import { STORE_PROFILE_VIEW_PERMISSION, type StoreProfileView } from '../store-profile/types.ts';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';

// What a waiting seller may prepare (ADR-0071 decision 2; sign-up PR 3.2). The panel has no rule of
// its own: each page's own read says whether it is open, and a refusal means closed.

/** Every page of a waiting seller waits for the menu's two reads, so a slow one is left out. */
const MENU_TIMEOUT_MS = 1_500;
const PRODUCTS_TIMEOUT_MS = 5_000;

// Kept for one request: the menu and the waiting page share them.
const readHours = cache(() => serverGet<unknown>(STORE_HOURS_PATH, { timeoutMs: MENU_TIMEOUT_MS }));
const readProfile = cache(() =>
  serverGet<StoreProfileView>('sellers/store-profile', { timeoutMs: MENU_TIMEOUT_MS }),
);

export type PrepareRead<T> =
  { readonly kind: 'ok'; readonly value: T } | { readonly kind: 'error' };

/** Null: closed to this seller. */
async function hoursRead(session: SellerSession): Promise<PrepareRead<StoreHoursView> | null> {
  if (!session.permissionKeys.includes(STORE_HOURS_VIEW_PERMISSION)) return null;
  const read = await readHours();
  if (read.kind === 'forbidden') return null;
  const view = read.kind === 'ok' ? storeHoursOf(read.body) : null;
  if (view === null) return { kind: 'error' };
  return view.enabled ? { kind: 'ok', value: view } : null;
}

async function profileRead(session: SellerSession): Promise<PrepareRead<StoreProfileView> | null> {
  if (!session.permissionKeys.includes(STORE_PROFILE_VIEW_PERMISSION)) return null;
  const read = await readProfile();
  if (read.kind === 'forbidden') return null;
  return read.kind === 'ok' ? { kind: 'ok', value: read.body } : { kind: 'error' };
}

/**
 * The menu items of a waiting seller. The store profile has no switch of its own, so its answer also
 * stands for the products. A read that fails hides its item: the menu never offers a page that may
 * send the seller back.
 */
export async function openBeforeApproval(session: SellerSession): Promise<OpenBeforeApproval> {
  if (session.sellerAccessState !== 'pending') return NOTHING_OPEN;
  const [hours, profile] = await Promise.all([hoursRead(session), profileRead(session)]);
  const open = profile?.kind === 'ok';
  return { products: open, storeProfile: open, storeHours: hours?.kind === 'ok' };
}

/** The steps of "Get ready while you wait"; two-step sign-in is open to every waiting seller. */
export async function readPrepareSteps(session: SellerSession): Promise<readonly PrepareStep[]> {
  const mayEdit = ['catalog.own-product.view', 'catalog.own-product.edit'].every((key) =>
    session.permissionKeys.includes(key),
  );
  const [hours, profile, products] = await Promise.all([
    hoursRead(session),
    profileRead(session),
    mayEdit
      ? serverGet<ProductOptions>('catalog/seller/products/options', {
          timeoutMs: PRODUCTS_TIMEOUT_MS,
        })
      : null,
  ]);
  const before = products?.kind === 'ok' ? (products.body.beforeApproval ?? null) : null;
  // A Market without a limit answers 0: nothing can be prepared there.
  const mayAdd =
    products?.kind === 'ok' &&
    products.body.sellerCanCreateProduct &&
    (before?.maxProducts ?? 0) > 0;
  return prepareStepsOf({
    secondFactorActive: session.secondFactorActive,
    hours,
    profile,
    products:
      products?.kind === 'ok'
        ? before === null || (before.products === 0 && !mayAdd)
          ? null
          : { kind: 'ok', value: before }
        : products === null || products.kind === 'forbidden'
          ? null
          : { kind: 'error' },
  });
}
