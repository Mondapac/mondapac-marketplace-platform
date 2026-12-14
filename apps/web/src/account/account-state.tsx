'use client';

import { usePathname, useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { Palette, TextSize } from '../preferences/preferences.ts';
import { useStore } from '../shell/store-context.tsx';
import * as api from './customer-api.ts';
import type {
  AccountOrder,
  AccountSource,
  EmailChoices,
  Money,
  NamedList,
  OrderPart,
  PickupCode,
  SavedAddress,
} from '../storefront/types.ts';

/** The profile fields of Settings. */
export interface Profile {
  readonly fullName: string;
  readonly email: string;
  readonly mobile: string;
}

/** A signed-in customer's look, saved to their account (the browser keeps a copy for first paint). */
export interface Appearance {
  readonly palette?: Palette;
  readonly textSize?: TextSize;
}

/** How a save ended: done, or refused with the fields to fix (`invalid`) or a limit or a failure. */
export type SaveOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'invalid' | 'limit' | 'failed';
      readonly fields: readonly api.FieldProblem[];
    };

/** How "Email me a link to set a password" ended (the Market's reset link, 60 minutes). */
export type PasswordLinkOutcome = 'sent' | 'throttled' | 'failed';

/** How a password change ended; each refusal has its own message. */
export type PasswordOutcome =
  'ok' | 'current-incorrect' | 'rejected' | 'invalid' | 'throttled' | 'failed';

/**
 * How "Get a new code" ended: the new code, or refused because the part has no code to renew any
 * more (collected, cancelled or no longer ready: `gone`) or because the request failed.
 */
export type RenewOutcome =
  | { readonly ok: true; readonly pickup: PickupCode }
  | { readonly ok: false; readonly reason: 'gone' | 'failed' };

/**
 * How cancelling one seller's part ended: done (also when it was already cancelled), or refused
 * because the seller made it ready meanwhile (`too-late`), it was cancelled another way meanwhile
 * (`already`; the page is stale), the order is not found (`gone`), refunds
 * are not available now (`unavailable`), or the request failed (try again).
 */
export type CancelPartOutcome =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly reason: 'too-late' | 'already' | 'gone' | 'unavailable' | 'failed';
    };

const CANCEL_UNAVAILABLE: ReadonlySet<string> = new Set([
  'ordering.refund-disabled',
  'ordering.refund-not-allowed',
  'ordering.refund-in-progress',
  'ordering.refund-tax-unknown',
  'ordering.refund-tax-unavailable',
  'ordering.refund-rejected',
  'conflict.retry',
]);

/** Whether the buyer may still cancel this part for free: the seller has not marked it ready. */
export const partCancellable = (part: OrderPart): boolean =>
  part.sellerOrderId !== undefined &&
  (part.status === 'awaiting-acceptance' || part.status === 'preparing');

/** The order after one of its parts was cancelled by the buyer; cancelled itself once every part is over. */
export function withPartCancelled(order: AccountOrder, sellerOrderId: string): AccountOrder {
  const parts = order.parts.map((part) =>
    part.sellerOrderId === sellerOrderId
      ? { ...part, status: 'cancelled' as const, cancelKind: 'customer' as const }
      : part,
  ) as unknown as AccountOrder['parts'];
  const over = parts.every((p) => ['cancelled', 'rejected', 'expired'].includes(p.status));
  return { ...order, parts, status: over ? 'cancelled' : order.status };
}

const GONE: ReadonlySet<string> = new Set([
  'ordering.order-not-found',
  'ordering.fulfilment-conflict',
]);

const SAMPLE_RENEWED_CODE: PickupCode = { code: '7319', attemptsLeft: 5, locked: false };

const SAVED: SaveOutcome = { ok: true };
const FAILED: SaveOutcome = { ok: false, reason: 'failed', fields: [] };

/** An order's identity: its id (live), else its reference (sample orders). Never the reference alone when there is an id. */
const sameOrder = (a: AccountOrder, b: AccountOrder): boolean =>
  (a.id ?? a.reference) === (b.id ?? b.reference);

interface AccountState {
  readonly source: AccountSource;
  readonly profile: Profile;
  /** Saves the profile. Live: only the name goes to the API (email and mobile are not editable). */
  readonly saveProfile: (profile: Profile) => Promise<SaveOutcome>;
  /** Changes the password. Sample: always done. */
  readonly changePassword: (current: string, next: string) => Promise<PasswordOutcome>;
  /**
   * Mails the account's own address the link to choose a password (the reset link, which proves
   * the mailbox): how a buyer without a password sets one. Sample: always sent.
   */
  readonly sendPasswordLink: () => Promise<PasswordLinkOutcome>;
  readonly orders: readonly AccountOrder[];
  /** The Market's IANA time zone (live only), in which order days are counted; null: the sample's own dates. */
  readonly marketTimezone: string | null;
  /**
   * Cancels an order no seller has confirmed yet; others are left as they are. Takes the order
   * (its id), never the short reference: the reference is only the first characters of a
   * time-ordered id, so two orders placed close together can share it.
   */
  readonly cancelOrder: (order: AccountOrder) => void;
  /**
   * Cancels one seller's part until it is ready, free, with a full refund. Live:
   * `POST /orders/{id}/seller-orders/{sellerOrderId}/cancel`; the order page shows the part as
   * cancelled only after the API said so.
   */
  readonly cancelPart: (order: AccountOrder, part: OrderPart) => Promise<CancelPartOutcome>;
  /**
   * Gets a new pickup code for one seller's part: the old code stops working and a lock from
   * wrong tries is lifted. Live: `POST /orders/{id}/pickup/{sellerId}/regenerate`, which answers
   * the new code to the buyer only. Sample: a fixed sample code.
   */
  readonly renewPickupCode: (order: AccountOrder, sellerId: string) => Promise<RenewOutcome>;
  readonly addresses: readonly SavedAddress[];
  /** Adds an address (empty id) or replaces the one with its id. */
  readonly saveAddress: (address: SavedAddress) => Promise<SaveOutcome>;
  readonly makeDefault: (id: string) => Promise<SaveOutcome>;
  /** Deletes an address; when it was the default, the first one left becomes the default. */
  readonly deleteAddress: (id: string) => Promise<SaveOutcome>;
  readonly lists: readonly NamedList[];
  readonly createList: (name: string) => void;
  readonly emails: EmailChoices;
  readonly setEmail: (key: keyof EmailChoices, on: boolean) => void;
  readonly appearance: Appearance;
  /** Saves a look change to the account (live: both values go to the API; sample: this tab only). */
  readonly saveAppearance: (change: Appearance) => void;
}

const AccountContext = createContext<AccountState | null>(null);

/** Whether every seller of an in-progress order is still to confirm it (it can be cancelled). */
export function cancellable(order: AccountOrder): boolean {
  return order.status === 'in-progress' && order.parts.every((p) => p.status === 'waiting');
}

function cancelParts([first, ...rest]: AccountOrder['parts']): AccountOrder['parts'] {
  const cancel = (part: OrderPart): OrderPart => ({ ...part, status: 'cancelled' });
  return [cancel(first), ...rest.map(cancel)];
}

/**
 * The item count, items subtotal, delivery fees and total of an order, with what discounts took
 * off the items and the delivery (zero without any). The total is what the buyer paid.
 */
export function orderTotals(order: AccountOrder): {
  count: number;
  items: Money;
  discount: Money;
  delivery: Money;
  deliveryDiscount: Money;
  total: Money;
} {
  const currency = order.includedTax.currency;
  let count = 0;
  let items = 0;
  let discount = 0;
  let delivery = 0;
  let deliveryDiscount = 0;
  for (const part of order.parts) {
    delivery += part.deliveryFee.amount;
    discount += part.discount?.amount ?? 0;
    deliveryDiscount += part.deliveryDiscount?.amount ?? 0;
    for (const line of part.lines) {
      count += line.quantity;
      items += line.unitPrice.amount * line.quantity;
    }
  }
  return {
    count,
    items: { amount: items, currency },
    discount: { amount: discount, currency },
    delivery: { amount: delivery, currency },
    deliveryDiscount: { amount: deliveryDiscount, currency },
    total: { amount: items - discount + delivery - deliveryDiscount, currency },
  };
}

/**
 * The account pages' client state, kept while the buyer moves between them. Live, the profile name,
 * password, look and address book go to the API; orders, lists and email choices, and everything
 * in sample mode, stay in this browser tab until their backends exist (handoffs/account.md).
 */
export function AccountProvider({
  source,
  children,
}: {
  readonly source: AccountSource;
  readonly children: ReactNode;
}) {
  const live = source.live;
  const { setCustomer } = useStore();
  const [profile, setProfile] = useState<Profile>({
    fullName: source.customer.fullName,
    email: source.customer.email,
    mobile: source.mobile,
  });
  const [orders, setOrders] = useState(source.orders);
  // The account layout reads the orders once and stays mounted while the buyer moves between its
  // pages (and returns from checkout), so a page opened later would show the orders of the first
  // read (BUG-F15: "No orders yet" with an order). Live, each page change asks for a fresh read, and
  // a new read replaces the list. Sample mode keeps its tab-only changes.
  const router = useRouter();
  const path = usePathname();
  const firstPath = useRef(true);
  const routerRef = useRef(router);
  routerRef.current = router;
  useEffect(() => {
    if (!live) return;
    if (firstPath.current) {
      firstPath.current = false;
      return;
    }
    routerRef.current.refresh();
  }, [live, path]);
  // An order the buyer changed here (cancelled, a new pickup code) keeps its local version when a
  // fresh read arrives, which can have been made before that change (the pickup-code e2e).
  const touched = useRef(new Set<string>());
  const orderKey = (o: AccountOrder): string => o.id ?? o.reference;
  const changeOrders = useCallback(
    (change: (current: readonly AccountOrder[]) => readonly AccountOrder[]) =>
      setOrders((current) => {
        const next = change(current);
        next.forEach((o, i) => {
          if (o !== current[i]) touched.current.add(o.id ?? o.reference);
        });
        return next;
      }),
    [],
  );
  useEffect(() => {
    if (!live) return;
    setOrders((current) =>
      source.orders.map((o) => {
        const mine = touched.current.has(orderKey(o))
          ? current.find((c) => orderKey(c) === orderKey(o))
          : undefined;
        return mine ?? o;
      }),
    );
  }, [live, source.orders]);
  const [addresses, setAddresses] = useState(source.customer.addresses);
  const [lists, setLists] = useState(source.lists);
  const [emails, setEmails] = useState(source.emails);
  const [appearance, setAppearance] = useState<Appearance>({});

  const cancelOrder = useCallback(
    (order: AccountOrder) =>
      changeOrders((current) =>
        current.map((o) =>
          sameOrder(o, order) && cancellable(o)
            ? {
                ...o,
                status: 'cancelled' as const,
                parts: cancelParts(o.parts),
              }
            : o,
        ),
      ),
    [],
  );
  const cancelPart = useCallback(
    async (order: AccountOrder, part: OrderPart): Promise<CancelPartOutcome> => {
      const sellerOrderId = part.sellerOrderId;
      if (sellerOrderId === undefined || !partCancellable(part)) {
        return { ok: false, reason: 'too-late' };
      }
      const settled = (): CancelPartOutcome => {
        changeOrders((current) =>
          current.map((o) => (sameOrder(o, order) ? withPartCancelled(o, sellerOrderId) : o)),
        );
        return { ok: true };
      };
      if (!live) return settled();
      if (order.id === undefined) return { ok: false, reason: 'failed' };
      const result = await api.cancelSellerOrderPart(order.id, sellerOrderId);
      if (result.kind === 'ok') return settled();
      if (result.kind === 'signed-out') setCustomer(null);
      if (result.kind === 'invalid') {
        if (result.code === 'ordering.seller-order-cancelled')
          return { ok: false, reason: 'already' };
        if (result.code === 'ordering.cancel-too-late') return { ok: false, reason: 'too-late' };
        if (result.code === 'ordering.order-not-found') return { ok: false, reason: 'gone' };
        if (CANCEL_UNAVAILABLE.has(result.code)) return { ok: false, reason: 'unavailable' };
      }
      return { ok: false, reason: 'failed' };
    },
    [live, setCustomer],
  );
  const renewPickupCode = useCallback(
    async (order: AccountOrder, sellerId: string): Promise<RenewOutcome> => {
      let pickup: PickupCode = SAMPLE_RENEWED_CODE;
      if (live) {
        if (order.id === undefined) return { ok: false, reason: 'failed' };
        const result = await api.regeneratePickupCode(order.id, sellerId);
        if (result.kind === 'signed-out') setCustomer(null);
        // Only "not found" and "not a ready, uncollected pickup part" mean there is no code any
        // more; a refused token (403) or a bad request is a failure the buyer can try again.
        if (result.kind === 'invalid' && GONE.has(result.code))
          return { ok: false, reason: 'gone' };
        if (result.kind !== 'ok') return { ok: false, reason: 'failed' };
        pickup = result.value;
      }
      changeOrders((current) =>
        current.map((o) =>
          sameOrder(o, order)
            ? {
                ...o,
                parts: o.parts.map((p) =>
                  p.sellerId === sellerId && p.pickup ? { ...p, pickup } : p,
                ) as unknown as AccountOrder['parts'],
              }
            : o,
        ),
      );
      return { ok: true, pickup };
    },
    [live, setCustomer],
  );
  // Live: a 401 means the session ended, so the store signs the buyer out (the log-in page shows).
  const settle = useCallback(
    (result: api.ApiResult<unknown>): SaveOutcome => {
      switch (result.kind) {
        case 'ok':
          return SAVED;
        case 'invalid':
          return {
            ok: false,
            reason: result.code === 'customers.address-limit-reached' ? 'limit' : 'invalid',
            fields: result.fields,
          };
        case 'signed-out':
          setCustomer(null);
          return FAILED;
        default:
          return FAILED;
      }
    },
    [setCustomer],
  );
  // Live: the book as the API holds it, also given to the store for checkout.
  const adoptBook = useCallback(
    (book: readonly SavedAddress[]) => {
      setAddresses(book);
      setCustomer((current) => (current ? { ...current, addresses: book } : current));
    },
    [setCustomer],
  );
  const reload = useCallback(
    async (result: api.ApiResult<unknown>): Promise<SaveOutcome> => {
      if (result.kind !== 'ok') return settle(result);
      const book = await api.listAddresses();
      if (book.kind === 'ok') adoptBook(book.value);
      return book.kind === 'ok' ? SAVED : settle(book);
    },
    [settle, adoptBook],
  );
  const saveAddress = useCallback(
    async (address: SavedAddress): Promise<SaveOutcome> => {
      if (live) {
        const input = {
          firstName: address.firstName,
          lastName: address.lastName,
          phone: address.phone,
          street: address.street,
          line2: address.line2,
          suburb: address.suburb,
          region: source.serviceArea.regionCode,
          postcode: address.postcode,
          deliveryNotes: address.deliveryNotes,
        };
        return reload(
          await (address.id === ''
            ? api.createAddress(input)
            : api.updateAddress(address.id, input)),
        );
      }
      setAddresses((current) =>
        current.some((a) => a.id === address.id)
          ? current.map((a) => (a.id === address.id ? address : a))
          : [
              ...current,
              { ...address, id: `address-${Date.now()}`, isDefault: current.length === 0 },
            ],
      );
      return SAVED;
    },
    [live, reload, source.serviceArea.regionCode],
  );
  const makeDefault = useCallback(
    async (id: string): Promise<SaveOutcome> => {
      if (live) {
        const result = await api.makeDefaultAddress(id);
        if (result.kind === 'ok') adoptBook(result.value);
        return settle(result);
      }
      setAddresses((current) => current.map((a) => ({ ...a, isDefault: a.id === id })));
      return SAVED;
    },
    [live, settle, adoptBook],
  );
  const deleteAddress = useCallback(
    async (id: string): Promise<SaveOutcome> => {
      if (live) return reload(await api.deleteAddress(id));
      setAddresses((current) => {
        const left = current.filter((a) => a.id !== id);
        if (left.length > 0 && !left.some((a) => a.isDefault))
          return left.map((a, i) => ({ ...a, isDefault: i === 0 }));
        return left;
      });
      return SAVED;
    },
    [live, reload],
  );
  const saveProfile = useCallback(
    async (next: Profile): Promise<SaveOutcome> => {
      if (live) {
        const name = next.fullName.trim();
        const result = await api.saveDisplayName(name);
        if (result.kind !== 'ok') return settle(result);
        setProfile((current) => ({ ...current, fullName: name }));
        setCustomer((current) =>
          current
            ? { ...current, fullName: name, firstName: name.split(/\s+/)[0] ?? name }
            : current,
        );
        return SAVED;
      }
      setProfile(next);
      return SAVED;
    },
    [live, settle, setCustomer],
  );
  const changePassword = useCallback(
    async (current: string, next: string): Promise<PasswordOutcome> => {
      if (!live) return 'ok';
      const result = await api.changePassword(current, next);
      if (result.kind === 'ok') return 'ok';
      if (result.kind === 'throttled') return 'throttled';
      if (result.kind === 'signed-out') setCustomer(null);
      if (result.kind !== 'invalid') return 'failed';
      if (result.code === 'password.current-incorrect') return 'current-incorrect';
      if (result.code === 'password.rejected') return 'rejected';
      return result.code === 'validation.failed' ? 'invalid' : 'failed';
    },
    [live, setCustomer],
  );
  const sendPasswordLink = useCallback(async (): Promise<PasswordLinkOutcome> => {
    if (!live) return 'sent';
    const result = await api.requestPasswordReset(profile.email);
    if (result.kind === 'ok') return 'sent';
    return result.kind === 'throttled' ? 'throttled' : 'failed';
  }, [live, profile.email]);
  const createList = useCallback(
    (name: string) =>
      setLists((current) => [...current, { id: `list-${current.length + 1}`, name, offerIds: [] }]),
    [],
  );
  const setEmail = useCallback(
    (key: keyof EmailChoices, on: boolean) => setEmails((current) => ({ ...current, [key]: on })),
    [],
  );
  const saveAppearance = useCallback(
    (change: Appearance) => {
      const merged = { ...appearance, ...change };
      setAppearance(merged);
      if (live)
        void api
          .saveAppearance({ palette: merged.palette ?? null, textSize: merged.textSize ?? null })
          .then((result) => {
            if (result.kind === 'signed-out') setCustomer(null);
          });
    },
    [appearance, live, setCustomer],
  );

  const value = useMemo(
    () => ({
      source,
      profile,
      saveProfile,
      changePassword,
      sendPasswordLink,
      orders,
      marketTimezone: source.marketTimezone ?? null,
      cancelOrder,
      cancelPart,
      renewPickupCode,
      addresses,
      saveAddress,
      makeDefault,
      deleteAddress,
      lists,
      createList,
      emails,
      setEmail,
      appearance,
      saveAppearance,
    }),
    [
      source,
      profile,
      saveProfile,
      changePassword,
      sendPasswordLink,
      orders,
      source.marketTimezone,
      cancelOrder,
      cancelPart,
      renewPickupCode,
      addresses,
      saveAddress,
      makeDefault,
      deleteAddress,
      lists,
      createList,
      emails,
      setEmail,
      appearance,
      saveAppearance,
    ],
  );
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): AccountState {
  const state = useContext(AccountContext);
  if (!state) throw new Error('useAccount outside AccountProvider');
  return state;
}
