'use client';

import { navigationTarget } from '@mondapac/ui/navigation-progress';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import { forgetBeenHere, rememberBeenHere } from '../account/been-here.ts';
import * as api from '../account/customer-api.ts';
import type { LoginReason } from '../account/login-reason.ts';
import { clearPendingCode, readPendingCode } from '../account/pending-code.ts';
import { EMPTY_DRAFT, readDraft, writeDraft } from '../checkout/checkout-draft.ts';
import {
  addMany as addManyUnits,
  addOne,
  limitLine,
  lineLimit,
  removeLine,
  removeOne,
  type Cart,
  type CartView,
  type CreditSplit,
} from '../cart/cart.ts';
import {
  EMPTY_LIVE_CART,
  liveCartOf,
  liveSavedOf,
  unitOf,
  type Departments,
  type LiveCart,
  type UnavailableLine,
} from '../cart/live-cart.ts';
import type { DeliverTo } from '../delivery/deliver-to.ts';
import { photoUrlBuilder } from '../storefront/photos.ts';
import type {
  AppliedDiscount,
  CartCoupon,
  CartItem,
  CartSource,
  CheckoutCustomer,
  DeliveryWish,
  Money,
} from '../storefront/types.ts';
import { withAnswer } from '../cart/discount-code.ts';
import { clearInvite } from '../invite/invite-cookie.ts';
import { TEXT_SIZE_COOKIE, savePreference } from '../preferences/preferences.ts';
import { applyPalette } from '../preferences/appearance-client.tsx';
import { confirmHere, forgetAtSignOut } from '../push/this-device.ts';
import { checkReachable, reachable } from './connection.ts';
import { coversPage, type OpenLayers } from './open-layers.ts';
import {
  forgetOrder,
  forgetOrderedLines,
  keepOrder,
  markCartMoving,
  orderedLines,
  readGuestLists,
  readKeptOrder,
  readStockChanges,
  sampleCartOf,
  takeCartMoving,
  writeGuestLists,
  writeStockChanges,
  type StockChange,
} from './tab-state.ts';

export type { StockChange } from './tab-state.ts';

/** The longest a press on Checkout waits for a cart change the API has not answered. */
export const CART_WAIT_MS = 4000;
/** A checkout page that never comes (the request was dropped) stops showing as on its way. */
export const CHECKOUT_GIVE_UP_MS = 15_000;

/** How a live sign-in ended; the log-in form shows a message for each refusal. */
export type SignInOutcome = 'ok' | 'wrong' | 'unverified' | 'disabled' | 'throttled' | 'failed';

/** How a live email confirmation ended (the link's page, `ux.md` A4). */
export type ConfirmOutcome = 'ok' | 'wrong' | 'rejected' | 'disabled' | 'throttled' | 'failed';

/** What the confirmation shows of the order just placed. */
export interface PlacedOrder {
  /** The API's order reference (`MP-7K3D-9QXA`); null when it could not be read yet. */
  readonly reference: string | null;
  /** Each seller part's reference by seller id; empty when not read. */
  readonly parts: Readonly<Record<string, string>>;
  /**
   * The API's order id, read again on the confirmation page until Stripe's signed event confirms
   * the payment (BUG-044); null on sample data, which has no order to read.
   */
  readonly orderId: string | null;
  readonly view: CartView;
  readonly address: string;
  readonly discountCode: string | null;
  /** The buyer's note to each seller, by seller id. */
  readonly notes: Readonly<Record<string, string>>;
  /** What store credit paid and what the card pays; null without store credit. */
  readonly credit: CreditSplit | null;
}

const NO_DEPARTMENTS: Departments = {};

const NO_SOURCE: CartSource = {
  items: {},
  sellers: {},
  tax: null,
  sampleDiscounts: {},
};

interface StoreState {
  readonly cart: Cart;
  readonly add: (id: string, unitPrice: Money, limit: number) => void;
  /** Adds several units of one line in one change, so a live cart sends the line once. */
  readonly addMany: (id: string, unitPrice: Money, limit: number, count: number) => void;
  readonly remove: (id: string) => void;
  /** Removes a whole line (the Remove link). */
  readonly removeLine: (id: string) => void;
  /** Lowers lines to the stock Pay found left (item id to units left). */
  readonly limitLines: (left: Readonly<Record<string, number>>) => void;
  /**
   * What Pay lowered for stock, by item name, so the cart can say it after checkout sends the
   * buyer back; null once dismissed or after the next checkout.
   */
  readonly stockChanges: readonly StockChange[] | null;
  readonly setStockChanges: (changes: readonly StockChange[] | null) => void;
  readonly clearCart: () => void;
  readonly cartSource: CartSource;
  /** Lines of the real cart that cannot be bought now; always empty on sample data. */
  readonly unavailable: readonly UnavailableLine[];
  /** Removes a line that cannot be bought now. */
  readonly removeUnavailable: (key: string) => void;
  /** Saved-for-later offer ids, newest last; not in the cart or its totals. */
  readonly saved: readonly string[];
  readonly saveForLater: (id: string) => void;
  /** Moves a saved item back to the cart (one unit). */
  readonly moveToCart: (id: string) => void;
  readonly removeSaved: (id: string) => void;
  /**
   * Waits for every cart change on its way to the API, then reads the cart (and the saved list of a
   * signed-in buyer) again, so a change made outside the cart screens (the assistant's cards) shows
   * at once in the header, the drawer and the cart page. A no-op on sample data.
   */
  readonly refreshCart: () => Promise<void>;
  /**
   * Runs `then` once the API has every cart change made so far (at once when it has), or after
   * {@link CART_WAIT_MS}. Before going to checkout: it is a new document, which reads the cart. A
   * buyer who does something else meanwhile (a click, Escape, Back) stays where they are.
   */
  readonly whenCartSent: (then: () => void) => void;
  /** Checkout was pressed and its page is on the way: the button and the top bar say so. */
  readonly openingCheckout: boolean;
  /** Live: the cart shown was read for the signed-in buyer, not as the guest they were before. */
  readonly accountCart: boolean;
  /**
   * True once the cart on screen is the real one: always on sample data, from the first render when
   * the server read the cart, otherwise after the browser's first read answered.
   */
  readonly cartReady: boolean;
  /** False until what this tab kept from the page before was read, just after the first render. */
  readonly tabRead: boolean;
  readonly discount: AppliedDiscount | null;
  readonly setDiscount: (discount: AppliedDiscount | null) => void;
  /** Live: the server said discount codes can work here now; until then there is no code box. */
  readonly codesOn: boolean;
  /** Live: this buyer's coupons against the cart, as the last price of the server had them. */
  readonly coupons: readonly CartCoupon[];
  /** Keeps what a price of the server says about `code` (the one it was asked with; null: none). */
  readonly noteCodeAnswer: (
    code: string | null,
    summary: Pick<api.CheckoutSummary, 'code' | 'codesOn' | 'coupons'>,
  ) => void;
  /** The server could not price the cart of now: what it said of the coupons no longer counts. */
  readonly notePriceFailed: () => void;
  /** True from then until the next price of the server. */
  readonly priceFailed: boolean;
  /** Checkout notes to sellers, by seller id. */
  readonly notes: Readonly<Record<string, string>>;
  readonly setNote: (sellerId: string, note: string) => void;
  /**
   * What the buyer picked per seller id at checkout: the method and, for a scheduled delivery, the
   * day and window. A pick counts only while the method is open and priced for the seller; a
   * seller without one has no delivery chosen yet.
   */
  readonly deliveryWish: Readonly<Record<string, DeliveryWish>>;
  readonly setDeliveryWish: (sellerId: string, wish: DeliveryWish) => void;
  /**
   * The total the buyer last saw when they left checkout for a store page (kept in this tab with
   * the delivery picks, notes and code); checkout compares it after the return and says if the
   * total changed. Null when they did not leave from checkout.
   */
  readonly leftWith: Money | null;
  readonly setLeftWith: (total: Money | null) => void;
  /** The cart drawer of the header's cart button. */
  readonly cartOpen: boolean;
  readonly setCartOpen: (open: boolean) => void;
  /** The signed-in customer at checkout; a sample log-in sets it until sessions are wired. */
  readonly customer: CheckoutCustomer | null;
  readonly setCustomer: Dispatch<SetStateAction<CheckoutCustomer | null>>;
  /** The storefront talks to the API: the session below is real; otherwise it is the sample one. */
  readonly live: boolean;
  /** False until the first session read has answered (live mode); the account pages wait for it. */
  readonly sessionReady: boolean;
  /** The first read got no answer about who is here: `customer` is null, but it may be a member. */
  readonly sessionUnknown: boolean;
  /** Live sign-in: signs in, reads the session and sets `customer`. */
  readonly signIn: (email: string, password: string) => Promise<SignInOutcome>;
  /** After a sign-in by emailed code: reads the session the API just opened and sets `customer`. */
  readonly finishCodeSignIn: () => Promise<'ok' | 'failed'>;
  /** Live email confirmation from the mailed link: confirms, signs in and sets `customer`. */
  readonly confirmEmail: (token: string, password: string) => Promise<ConfirmOutcome>;
  /** Ends the session (live) and clears `customer`. */
  /** False when the API could not end the session: the buyer stays signed in. */
  readonly signOut: () => Promise<boolean>;
  /**
   * After something else ended sessions (a password reset): reads the session again and, when
   * this browser's has ended, clears the signed-in state as Log out does, without calling the API.
   * A session of another account stays signed in.
   */
  readonly checkSessionEnded: () => Promise<void>;
  readonly placedOrder: PlacedOrder | null;
  readonly setPlacedOrder: (order: PlacedOrder | null) => void;
  /**
   * The cart of now became this order: empties it here, and keeps the order's id and lines in this
   * tab, so the next document does not show the paid items while the API still has them.
   */
  readonly cartOrdered: (orderId: string | null) => void;
  /** That order was not paid, or its buyer is no longer logged in: the tab forgets it. */
  readonly cartNotOrdered: () => void;
  readonly browseOpen: boolean;
  readonly setBrowseOpen: (open: boolean) => void;
  /** The open item of the mega menu bar; null while closed or while any overlay is open. */
  readonly megaOpen: string | null;
  readonly setMegaOpen: (item: string | null) => void;
  /** The mega menu drawer of the phone and tablet layout (the header's Menu button). */
  readonly megaDrawerOpen: boolean;
  readonly setMegaDrawerOpen: (open: boolean) => void;
  readonly searchOpen: boolean;
  readonly setSearchOpen: (open: boolean) => void;
  readonly filtersOpen: boolean;
  readonly setFiltersOpen: (open: boolean) => void;
  /** A page's own modal dialog (the seller card on phone and tablet) is open. */
  readonly dialogOpen: boolean;
  readonly setDialogOpen: (open: boolean) => void;
  /** A press in Google's One Tap window is being answered (../one-tap/one-tap.tsx). */
  readonly setOneTapOpen: (open: boolean) => void;
  /** The Deliver to modal of the header button. */
  readonly deliverOpen: boolean;
  readonly setDeliverOpen: (open: boolean) => void;
  /** The language list of the header (./language-picker.tsx). */
  readonly languageOpen: boolean;
  readonly setLanguageOpen: (open: boolean) => void;
  /** The confirmed delivery location; null shows the storefront's default area. */
  readonly deliverTo: DeliverTo | null;
  readonly setDeliverTo: (to: DeliverTo) => void;
  /**
   * The approximate area guessed from the connection (edge location headers) on a visit with no
   * confirmed location; null when there is none. Shown as "Near …", never stored.
   */
  readonly deliverGuess: DeliverTo | null;
  /** The log-in dialog (header Log in, the rail's My Account, the Account tab when signed out). */
  readonly loginOpen: boolean;
  /** `reason` says what the buyer asked for that needs an account; the dialog names it. */
  readonly setLoginOpen: (open: boolean, reason?: LoginReason) => void;
  /** Why the dialog is open; null for a plain Log in and while it is closed. */
  readonly loginReason: LoginReason | null;
  /** The account menu panel of the phone and tablet layout (the Account tab when signed in). */
  readonly accountOpen: boolean;
  readonly setAccountOpen: (open: boolean) => void;
  /** The buyer assistant's chat is open (docked, or a sheet on a phone). */
  readonly assistantOpen: boolean;
  readonly setAssistantOpen: (open: boolean) => void;
  /** Everything open now; `open-layers.ts` says what each does to the popup and the page. */
  readonly layers: OpenLayers;
  /** Counts a page window as open until the returned function runs; see `usePageWindow`. */
  readonly openPageWindow: () => () => void;
  /** Whether the marketplace answers; offline, the cart cannot change and checkout is blocked. */
  readonly online: boolean;
  /** Try again: checks the connection and updates `online`; resolves to the result. */
  readonly checkConnection: () => Promise<boolean>;
}

/**
 * A cart as the API has it, or an empty one while it is exactly the order this tab just placed. All
 * or nothing: the API prices and orders its whole cart, so no line of it may be hidden beside others.
 */
function withoutOrdered(next: LiveCart): Pick<LiveCart, 'cart' | 'unavailable'> {
  const ordered = orderedLines();
  const lines = Object.entries(next.lineIds);
  const same =
    lines.length > 0 &&
    lines.length === Object.keys(ordered).length &&
    lines.every(([key, lineId]) => {
      // The order itself can take the last of the stock: that line then reads as unavailable.
      const units = ordered[lineId];
      return units !== undefined && units === (next.cart[key]?.quantity ?? units);
    });
  return same ? { cart: {}, unavailable: [] } : next;
}

const StoreContext = createContext<StoreState | null>(null);

/** Client state shared by the shell and the page: the cart and the overlays. */
/** Where product photos come from, for the real cart's thumbnails (null: no photos). */
export interface PhotoBase {
  readonly origin: string;
  readonly marketId: string;
}

export function StoreProvider({
  cartSource = NO_SOURCE,
  initialCart = {},
  initialLiveCart = null,
  photoBase = null,
  departments = NO_DEPARTMENTS,
  initialDeliverTo = null,
  deliverGuess = null,
  initialCustomer = null,
  live = false,
  children,
}: {
  readonly cartSource?: CartSource;
  /** The lines to start with (sample data; tests). */
  readonly initialCart?: Cart;
  /**
   * Live: the buyer's cart as the server read it for this page; null reads it in the browser
   * once the page is up.
   */
  readonly initialLiveCart?: LiveCart | null;
  readonly photoBase?: PhotoBase | null;
  /** Department slug by category id: the picture of a cart line without a photo. */
  readonly departments?: Departments;
  /** The location kept in this browser (the delivery cookie). */
  readonly initialDeliverTo?: DeliverTo | null;
  /** The approximate area guessed from the connection (see the context's `deliverGuess`). */
  readonly deliverGuess?: DeliverTo | null;
  /** The signed-in customer to start with (tests; the session once it is read). */
  readonly initialCustomer?: CheckoutCustomer | null;
  /** The storefront talks to the API (`API_BASE_URL` is set). */
  readonly live?: boolean;
  readonly children: ReactNode;
}) {
  const [cart, setCart] = useState<Cart>(initialLiveCart?.cart ?? initialCart);
  const [source, setSource] = useState<CartSource>(
    initialLiveCart?.source ?? (live ? EMPTY_LIVE_CART.source : cartSource),
  );
  const [unavailable, setUnavailable] = useState<readonly UnavailableLine[]>(
    initialLiveCart?.unavailable ?? [],
  );
  const [cartReady, setCartReady] = useState(!live || initialLiveCart !== null);
  const [cartOpen, setCartOpen] = useState(false);
  const [customer, setCustomer] = useState<CheckoutCustomer | null>(initialCustomer);
  const [sessionReady, setSessionReady] = useState(!live);
  const [sessionUnknown, setSessionUnknown] = useState(false);
  const [saved, setSaved] = useState<readonly string[]>([]);
  // What saved items look like: they are no longer in the cart read.
  const savedItems = useRef<Readonly<Record<string, CartItem>>>({});
  /** The API's id of each item of an account's list; a guest's items have none. */
  const savedIds = useRef<Record<string, string>>({});
  const [discount, setDiscount] = useState<AppliedDiscount | null>(null);
  const [codesOn, setCodesOn] = useState(false);
  const [coupons, setCoupons] = useState<readonly CartCoupon[]>([]);
  const [priceFailed, setPriceFailed] = useState(false);
  const noteCodeAnswer = useCallback<StoreState['noteCodeAnswer']>((code, summary) => {
    setCodesOn(summary.codesOn);
    setCoupons(summary.coupons);
    setPriceFailed(false);
    setDiscount((current) => withAnswer(current, code, summary.code));
  }, []);
  const notePriceFailed = useCallback(() => {
    setCoupons([]);
    setPriceFailed(true);
  }, []);
  // The coupons are one buyer's: they go with the session, however it ends.
  const signedInAs = customer?.email ?? null;
  useEffect(() => setCoupons([]), [signedInAs]);
  const [notes, setNotes] = useState<Readonly<Record<string, string>>>({});
  const [deliveryWish, setDeliveryWishes] = useState<Readonly<Record<string, DeliveryWish>>>({});
  const [leftWith, setLeftWith] = useState<Money | null>(null);
  // Checkout's picks, notes and code live in this tab (sessionStorage) so a visit to a store page,
  // or a reload, keeps them. Read once after the first render (never during it: the server has no
  // storage) and written on every change after that.
  const [draftRead, setDraftRead] = useState(false);
  const showGuestList = useCallback((items: Readonly<Record<string, CartItem>>) => {
    savedItems.current = items;
    setSaved(Object.keys(items));
    setSource((current) => ({ ...current, items: { ...current.items, ...items } }));
  }, []);
  const [stockChanges, setStockChanges] = useState<readonly StockChange[] | null>(null);
  useEffect(() => {
    const draft = readDraft();
    if (draft !== EMPTY_DRAFT) {
      setNotes(draft.notes);
      setDeliveryWishes(draft.deliveryWish);
      setDiscount(draft.discount);
      setLeftWith(draft.leftWith);
    }
    const changes = readStockChanges();
    if (changes !== null) setStockChanges(changes);
    const lists = readGuestLists();
    if (Object.keys(lists.saved).length > 0) showGuestList(lists.saved);
    if (!live && Object.keys(initialCart).length === 0 && Object.keys(lists.units).length > 0) {
      setCart(sampleCartOf(lists.units, cartSource.items));
    }
    setDraftRead(true);
    // Once, with the first render's props: later changes are the buyer's own.
  }, []);
  useEffect(() => {
    if (draftRead) writeStockChanges(stockChanges);
  }, [draftRead, stockChanges]);
  // A guest's saved items (an account's are the API's), and the cart where there is no API.
  useEffect(() => {
    if (!draftRead) return;
    // The session can end while the account's list is still on the page: that list is never kept.
    const kept = customer === null ? saved.filter((id) => savedIds.current[id] === undefined) : [];
    writeGuestLists({
      saved: Object.fromEntries(
        kept.flatMap((id) => {
          const item = source.items[id];
          return item === undefined ? [] : [[id, item]];
        }),
      ),
      units: live
        ? {}
        : Object.fromEntries(Object.entries(cart).map(([id, line]) => [id, line.quantity])),
    });
  }, [draftRead, customer, saved, source, live, cart]);
  useEffect(() => {
    if (!draftRead) return;
    writeDraft({ notes, deliveryWish, discount, leftWith });
  }, [draftRead, notes, deliveryWish, discount, leftWith]);
  const [placedOrder, setPlacedOrder] = useState<PlacedOrder | null>(null);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [languageOpen, setLanguageShown] = useState(false);
  const [deliverTo, setDeliverTo] = useState<DeliverTo | null>(initialDeliverTo);
  const [loginOpen, setLoginShown] = useState(false);
  const [loginReason, setLoginReason] = useState<LoginReason | null>(null);
  const setLoginOpen = useCallback((open: boolean, reason?: LoginReason) => {
    setLoginShown(open);
    setLoginReason(open ? (reason ?? null) : null);
  }, []);
  const [accountOpen, setAccountOpen] = useState(false);
  // One thing open at a time: an overlay closes the mega menu panel, also for after it closes. (The
  // reverse cannot happen: the header is inert behind an overlay.)
  const [megaItem, setMegaOpen] = useState<string | null>(null);
  const [megaDrawerOpen, setMegaDrawerOpen] = useState(false);
  // The header stays usable beside the mega menu panel, so opening the list closes that panel.
  const setLanguageOpen = useCallback((open: boolean) => {
    if (open) setMegaOpen(null);
    setLanguageShown(open);
  }, []);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [oneTapOpen, setOneTapOpen] = useState(false);
  const [pageWindows, setPageWindows] = useState(0);
  const openPageWindow = useCallback(() => {
    setPageWindows((count) => count + 1);
    return () => setPageWindows((count) => count - 1);
  }, []);
  const layers = useMemo<OpenLayers>(() => {
    const open: OpenLayers = {
      megaPanel: megaItem !== null,
      megaDrawer: megaDrawerOpen,
      browse: browseOpen,
      search: searchOpen,
      filters: filtersOpen,
      cart: cartOpen,
      login: loginOpen,
      account: accountOpen,
      deliver: deliverOpen,
      language: languageOpen,
      dialog: dialogOpen,
      pageWindow: pageWindows > 0,
      assistant: assistantOpen,
      oneTap: oneTapOpen,
    };
    return coversPage(open) ? { ...open, megaPanel: false } : open;
  }, [
    megaItem,
    megaDrawerOpen,
    browseOpen,
    searchOpen,
    filtersOpen,
    cartOpen,
    loginOpen,
    accountOpen,
    deliverOpen,
    languageOpen,
    dialogOpen,
    pageWindows,
    assistantOpen,
    oneTapOpen,
  ]);
  const overlay = coversPage(layers);
  const megaOpen = layers.megaPanel ? megaItem : null;
  useEffect(() => {
    if (overlay) setMegaOpen(null);
  }, [overlay]);
  const [online, setOnlineState] = useState(true);
  // Offline the cart does not change; read by the cart changes, which stay stable callbacks.
  const onlineRef = useRef(true);
  const setOnline = useCallback((value: boolean) => {
    onlineRef.current = value;
    setOnlineState(value);
  }, []);
  useEffect(() => {
    setOnline(navigator.onLine);
    // The online event comes as soon as a network is up; check that the marketplace answers.
    const back = () => void reachable().then(setOnline);
    const lost = () => setOnline(false);
    window.addEventListener('online', back);
    window.addEventListener('offline', lost);
    return () => {
      window.removeEventListener('online', back);
      window.removeEventListener('offline', lost);
    };
  }, [setOnline]);
  const checkConnection = useCallback(async () => {
    const ok = await checkReachable();
    setOnline(ok);
    return ok;
  }, [setOnline]);
  // The real cart (live): every change shows at once and is then sent to the API one at a time;
  // once nothing is waiting, the cart is read again, so a refused change goes back to the truth.
  const cartRef = useRef(cart);
  cartRef.current = cart;
  const lineIds = useRef<Record<string, string>>(initialLiveCart?.lineIds ?? {});
  const customerRef = useRef(customer);
  customerRef.current = customer;
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  // The last change itself, without the reads after it.
  const sent = useRef<Promise<unknown>>(Promise.resolve());
  const photo = useMemo(
    () => (photoBase === null ? null : photoUrlBuilder(photoBase.origin, photoBase.marketId)),
    [photoBase],
  );
  const applyCart = useCallback((next: LiveCart) => {
    lineIds.current = { ...next.lineIds };
    const shown = withoutOrdered(next);
    setCart(shown.cart);
    setSource({ ...next.source, items: { ...savedItems.current, ...next.source.items } });
    setUnavailable(shown.unavailable);
    setCartReady(true);
  }, []);
  const [accountCart, setAccountCart] = useState(false);
  const readCart = useCallback(async () => {
    const forAccount = customerRef.current !== null;
    const read = await api.readCart();
    const next = read.kind === 'ok' ? liveCartOf(read.value, photo, departments) : null;
    if (waiting.current > 0) return;
    if (next !== null) {
      applyCart(next);
      setAccountCart(forAccount);
    }
    // The tax figure of an earlier cart stays unknown when the changed cart cannot be read.
    else setSource((current) => ({ ...current, tax: null }));
  }, [photo, departments, applyCart]);
  const readSaved = useCallback(async () => {
    const read = await api.readSaved();
    const items = read.kind === 'ok' ? liveSavedOf(read.value, photo, departments) : null;
    if (items === null) return;
    savedIds.current = Object.fromEntries(items.map((entry) => [entry.key, entry.savedId]));
    savedItems.current = Object.fromEntries(
      items.flatMap((entry) => (entry.item === null ? [] : [[entry.key, entry.item]])),
    );
    setSaved(items.map((entry) => entry.key));
    setSource((current) => ({ ...current, items: { ...current.items, ...savedItems.current } }));
  }, [photo, departments]);
  /** Runs one API change after the ones before it, then reads the cart (and the list) again. */
  const send = useCallback(
    (change: () => Promise<unknown>, alsoSaved = false) => {
      waiting.current += 1;
      const done = queue.current.then(change).catch(() => undefined);
      sent.current = done;
      queue.current = done.then(async () => {
        waiting.current -= 1;
        if (waiting.current > 0) return;
        await readCart();
        if (alsoSaved && customerRef.current !== null) await readSaved();
      });
    },
    [readCart, readSaved],
  );
  /** Sends a line's quantity as the screen now shows it: add, set or remove. */
  const syncLine = useCallback(
    (id: string) => {
      const unit = unitOf(id);
      if (unit === null) return;
      send(async () => {
        const quantity = cartRef.current[id]?.quantity ?? 0;
        const lineId = lineIds.current[id];
        if (lineId === undefined) {
          if (quantity > 0) await api.addCartItem(unit.offerId, unit.variantId, quantity);
        } else if (quantity === 0) {
          await api.removeCartLine(lineId);
          delete lineIds.current[id];
        } else {
          await api.setCartLineQuantity(lineId, quantity);
        }
      });
    },
    [send],
  );
  /** Changes the cart on screen; live, then sends the line. A sample product id is not sent. */
  const change = useCallback(
    (id: string, next: (current: Cart) => Cart) => {
      if (!onlineRef.current) return;
      if (live && unitOf(id) === null) return;
      const updated = next(cartRef.current);
      cartRef.current = updated;
      setCart(updated);
      if (!live) return;
      forgetOrderedLines();
      syncLine(id);
    },
    [live, syncLine],
  );
  const add = useCallback(
    (id: string, unitPrice: Money, limit: number) =>
      change(id, (current) => addOne(current, id, unitPrice, limit)),
    [change],
  );
  const addMany = useCallback(
    (id: string, unitPrice: Money, limit: number, count: number) =>
      change(id, (current) => addManyUnits(current, id, unitPrice, limit, count)),
    [change],
  );
  const remove = useCallback(
    (id: string) => change(id, (current) => removeOne(current, id)),
    [change],
  );
  const dropLine = useCallback(
    (id: string) => change(id, (current) => removeLine(current, id)),
    [change],
  );
  const removeUnavailable = useCallback(
    (key: string) => {
      const lineId = lineIds.current[key];
      if (!onlineRef.current || lineId === undefined) return;
      setUnavailable((current) => current.filter((line) => line.key !== key));
      send(() => api.removeCartLine(lineId));
    },
    [send],
  );
  const [openingCheckout, setOpeningCheckout] = useState(false);
  const stopWaiting = useRef<(() => void) | null>(null);
  const whenCartSent = useCallback((then: () => void) => {
    stopWaiting.current?.();
    // Checkout is a new document: until it comes this page stays, so it shows that the press counted.
    const leave = () => {
      const arrived = () => {
        clearTimeout(giveUp);
        document.removeEventListener('click', elsewhere, true);
        window.removeEventListener('popstate', back);
        window.removeEventListener('pageshow', restored);
        stopWaiting.current = null;
      };
      const back = () => {
        arrived();
        setOpeningCheckout(false);
      };
      const elsewhere = (event: MouseEvent) => {
        if (navigationTarget(event, new URL(window.location.href)) !== null) back();
      };
      // Back to this page as the browser kept it.
      const restored = (event: PageTransitionEvent) => {
        if (event.persisted) back();
      };
      const giveUp = setTimeout(back, CHECKOUT_GIVE_UP_MS);
      stopWaiting.current = arrived;
      document.addEventListener('click', elsewhere, true);
      window.addEventListener('popstate', back);
      window.addEventListener('pageshow', restored);
      setOpeningCheckout(true);
      then();
    };
    if (waiting.current === 0) {
      leave();
      return;
    }
    const stop = () => {
      clearTimeout(timer);
      document.removeEventListener('click', cancel, true);
      document.removeEventListener('keydown', escape, true);
      window.removeEventListener('popstate', cancel);
      stopWaiting.current = null;
    };
    const cancel = () => {
      stop();
      setOpeningCheckout(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') cancel();
    };
    const once = () => {
      if (stopWaiting.current !== stop) return;
      stop();
      leave();
    };
    const timer = setTimeout(once, CART_WAIT_MS);
    stopWaiting.current = stop;
    // The capture phase of the press that asked for this is over: only a later one counts.
    document.addEventListener('click', cancel, true);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('popstate', cancel);
    setOpeningCheckout(true);
    void sent.current.then(once);
  }, []);
  useEffect(() => () => stopWaiting.current?.(), []);
  // A page that goes away with a change on its way (sent with `keepalive`): the next one reads the
  // cart again in the browser, since its server may have read it too early.
  useEffect(() => {
    if (!live) return;
    const left = () => {
      if (waiting.current > 0) markCartMoving();
    };
    window.addEventListener('pagehide', left);
    return () => window.removeEventListener('pagehide', left);
  }, [live]);
  const limitLines = useCallback((left: Readonly<Record<string, number>>) => {
    setCart((current) =>
      Object.entries(left).reduce((cart, [id, units]) => limitLine(cart, id, units), current),
    );
  }, []);
  const clearCart = useCallback(() => {
    setCart({});
    setDiscount(null);
    setCoupons([]);
    setNotes({});
    setDeliveryWishes({});
    setLeftWith(null);
  }, []);
  const cartOrdered = useCallback(
    (orderId: string | null) => {
      // Once an order: shown again, the cart it names is no longer the one it was made of.
      if (orderId !== null && readKeptOrder()?.orderId !== orderId) {
        keepOrder(
          orderId,
          Object.fromEntries(
            // Back from the bank, a line the order took the last of reads as unavailable, without
            // its units: it counts as one, and is compared by its id alone (`withoutOrdered`).
            Object.entries(lineIds.current).map(([id, lineId]) => [
              lineId,
              cartRef.current[id]?.quantity ?? 1,
            ]),
          ),
        );
      }
      clearCart();
      setUnavailable([]);
    },
    [clearCart],
  );
  const cartNotOrdered = useCallback(() => forgetOrder(), []);
  const saveForLater = useCallback(
    (id: string) => {
      if (!onlineRef.current) return;
      const item = source.items[id];
      if (item) savedItems.current = { ...savedItems.current, [id]: item };
      setSaved((current) => (current.includes(id) ? current : [...current, id]));
      const lineId = lineIds.current[id];
      if (live && customerRef.current !== null && lineId !== undefined) {
        // The account keeps the list: the API moves the line in one step.
        const updated = removeLine(cartRef.current, id);
        cartRef.current = updated;
        setCart(updated);
        send(() => api.saveCartLine(lineId), true);
        return;
      }
      // A guest's list stays in this browser; the line leaves the cart.
      change(id, (current) => removeLine(current, id));
    },
    [live, source, send, change],
  );
  const removeSaved = useCallback(
    (id: string) => {
      setSaved((current) => current.filter((s) => s !== id));
      const savedId = savedIds.current[id];
      if (live && customerRef.current !== null && savedId !== undefined) {
        send(() => api.removeSavedItem(savedId), true);
      }
    },
    [live, send],
  );
  const moveToCart = useCallback(
    (id: string) => {
      const item = source.items[id];
      if (!item || !onlineRef.current) return;
      setSaved((current) => current.filter((s) => s !== id));
      const savedId = savedIds.current[id];
      if (live && customerRef.current !== null && savedId !== undefined) {
        const updated = addOne(cartRef.current, id, item.price, lineLimit(item.lowStock));
        forgetOrderedLines();
        cartRef.current = updated;
        setCart(updated);
        send(() => api.moveSavedToCart(savedId), true);
        return;
      }
      change(id, (current) => addOne(current, id, item.price, lineLimit(item.lowStock)));
    },
    [live, source, send, change],
  );
  const refreshCart = useCallback(async () => {
    if (!live) return;
    await queue.current;
    await readCart();
    if (customerRef.current !== null) await readSaved();
  }, [live, readCart, readSaved]);
  const setNote = useCallback(
    (sellerId: string, note: string) => setNotes((current) => ({ ...current, [sellerId]: note })),
    [],
  );
  const setDeliveryWish = useCallback(
    (sellerId: string, wish: DeliveryWish) =>
      setDeliveryWishes((current) => ({ ...current, [sellerId]: wish })),
    [],
  );
  // Live: the first load asks the API who is signed in (401 means nobody), reads the cart when
  // the server could not, and a signed-in buyer's saved list.
  const readAll = useCallback(
    (cartToo: boolean) => {
      let current = true;
      if (cartToo) void readCart();
      const order = readKeptOrder();
      if (order !== null && Object.keys(orderedLines()).length > 0) {
        // An order that was not paid gives its cart back.
        void api.readOrderOutcome(order.orderId).then((answer) => {
          if (!current || answer.kind !== 'ok' || answer.value !== 'not-paid') return;
          forgetOrderedLines();
          void readCart();
        });
      }
      void readVisitor().then(({ customer: read, known }) => {
        if (!current) return;
        setSessionUnknown(!known);
        if (read) {
          // Also back from Google or Facebook, which signs in without this page's forms.
          clearPendingCode();
          customerRef.current = read;
          setCustomer(read);
          void readSaved();
        } else {
          // The server read a customer for this page, but the session has ended since.
          // As a log out: on a shared computer the account's list and order go with it.
          if (known) forgetOrder();
          if (known && customerRef.current !== null) {
            customerRef.current = null;
            savedIds.current = {};
            savedItems.current = {};
            setSaved([]);
            setCustomer(null);
          }
          // Still a guest: an address whose code ended while the page was away goes now.
          readPendingCode();
        }
        setSessionReady(true);
      });
      return () => {
        current = false;
      };
    },
    [readCart, readSaved],
  );
  useEffect(() => {
    if (!live) return;
    if (initialLiveCart !== null) {
      const shown = withoutOrdered(initialLiveCart);
      if (shown !== initialLiveCart) {
        setCart(shown.cart);
        setUnavailable(shown.unavailable);
      }
    }
    return readAll(takeCartMoving() || initialLiveCart === null);
    // Only on the first load: later reads follow the buyer's own changes.
  }, [live]);
  // Back or Forward showed this page as it was left (the browser's page cache). Checkout is another
  // document, so the cart, the log-in and the checkout picks may have changed there: read them again.
  useEffect(() => {
    if (!live) return;
    let stop: (() => void) | undefined;
    const shown = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      const draft = readDraft();
      setNotes(draft.notes);
      setDeliveryWishes(draft.deliveryWish);
      setDiscount(draft.discount);
      setLeftWith(draft.leftWith);
      setStockChanges(readStockChanges());
      stopWaiting.current?.();
      setOpeningCheckout(false);
      if (customerRef.current === null) showGuestList(readGuestLists().saved);
      takeCartMoving();
      stop?.();
      stop = readAll(true);
    };
    window.addEventListener('pageshow', shown);
    return () => {
      window.removeEventListener('pageshow', shown);
      stop?.();
    };
  }, [live, readAll, showGuestList]);
  // The API has just started a session (sign-in or email confirmation): read who it is.
  const startSession = useCallback(async (): Promise<'ok' | 'failed'> => {
    clearPendingCode();
    const { customer: read, known } = await readVisitor();
    setSessionUnknown(!known);
    if (!read) return 'failed';
    rememberBeenHere();
    setAccountCart(false);
    customerRef.current = read;
    setCustomer(read);
    // The relay moved this browser's guest cart into the account: show the account's cart and
    // list. Items saved as a guest stay in this browser's list until moved.
    void readCart().then(readSaved);
    return 'ok';
  }, [readCart, readSaved]);
  const signIn = useCallback(
    async (email: string, password: string): Promise<SignInOutcome> => {
      const result = await api.signIn(email, password);
      if (result.kind === 'signed-out') return 'wrong';
      if (result.kind === 'throttled') return 'throttled';
      if (result.kind === 'invalid') {
        if (result.code === 'email-verification-required') return 'unverified';
        return result.code === 'account.disabled' ? 'disabled' : 'failed';
      }
      if (result.kind !== 'ok') return 'failed';
      return startSession();
    },
    [startSession],
  );
  const confirmEmail = useCallback(
    async (token: string, password: string): Promise<ConfirmOutcome> => {
      const result = await api.confirmEmail(token, password);
      if (result.kind === 'signed-out') return 'wrong';
      if (result.kind === 'throttled') return 'throttled';
      if (result.kind === 'invalid') {
        if (result.code === 'link.rejected') return 'rejected';
        return result.code === 'account.disabled' ? 'disabled' : 'failed';
      }
      if (result.kind !== 'ok') return 'failed';
      return startSession();
    },
    [startSession],
  );
  // The buyer is logged out here only once the API ended the session (or it had already ended):
  // on a shared computer a live cookie would sign them back in on the next page.
  /** The signed-in state of this browser, cleared once its session has ended. */
  const clearSignedIn = useCallback(() => {
    if (live) {
      // The account's cart and list are not this browser's: show the (empty) guest cart.
      customerRef.current = null;
      savedIds.current = {};
      savedItems.current = {};
      setSaved([]);
      void readCart();
    }
    // An invitation kept for this browser's sign-up must not carry over to the next person who
    // signs in on it (a shared computer).
    clearInvite();
    // Nor the address a sign-in code was asked for, nor that somebody logged in here.
    clearPendingCode();
    forgetBeenHere();
    // Nor the order they placed.
    forgetOrder();
    setSessionUnknown(false);
    // Nor a discount code: it may be the account's own. (A session that ran out at Pay keeps it.)
    setDiscount(null);
    setCustomer(null);
  }, [live, readCart]);
  // Each time the site opens signed in, a browser with notifications on tells the API so; without a
  // subscription this asks nothing. Not answered, it asks again when the buyer comes back to the
  // tab: until then the subscription may still be of another customer of this browser.
  useEffect(() => {
    if (!live || signedInAs === null) return;
    let answered = false;
    const tell = () => {
      if (answered || document.visibilityState !== 'visible') return;
      void confirmHere().then(({ kind }) => {
        answered = kind !== 'unanswered';
      });
    };
    tell();
    document.addEventListener('visibilitychange', tell);
    return () => document.removeEventListener('visibilitychange', tell);
  }, [live, signedInAs]);
  const signOut = useCallback(async (): Promise<boolean> => {
    if (live) {
      const result = await api.signOut();
      if (result.kind !== 'ok' && result.kind !== 'signed-out') return false;
      await forgetAtSignOut();
    }
    clearSignedIn();
    return true;
  }, [live, clearSignedIn]);
  const checkSessionEnded = useCallback(async (): Promise<void> => {
    if (!live) return;
    // The token belonged to a session that may have ended; the read gives the current one.
    api.forgetCsrfToken();
    const session = await api.readSession();
    if (session.kind === 'signed-out') clearSignedIn();
  }, [live, clearSignedIn]);
  const value = useMemo(
    () => ({
      cart,
      add,
      addMany,
      remove,
      removeLine: dropLine,
      limitLines,
      stockChanges,
      setStockChanges,
      clearCart,
      cartSource: source,
      unavailable,
      removeUnavailable,
      saved,
      saveForLater,
      moveToCart,
      removeSaved,
      refreshCart,
      accountCart,
      cartReady,
      tabRead: draftRead,
      whenCartSent,
      openingCheckout,
      discount,
      setDiscount,
      codesOn,
      coupons,
      noteCodeAnswer,
      notePriceFailed,
      priceFailed,
      notes,
      setNote,
      deliveryWish,
      setDeliveryWish,
      leftWith,
      setLeftWith,
      cartOpen,
      setCartOpen,
      customer,
      setCustomer,
      live,
      sessionReady,
      sessionUnknown,
      signIn,
      confirmEmail,
      finishCodeSignIn: startSession,
      signOut,
      checkSessionEnded,
      placedOrder,
      setPlacedOrder,
      cartOrdered,
      cartNotOrdered,
      browseOpen,
      setBrowseOpen,
      megaOpen,
      setMegaOpen,
      megaDrawerOpen,
      setMegaDrawerOpen,
      searchOpen,
      setSearchOpen,
      filtersOpen,
      setFiltersOpen,
      dialogOpen,
      setDialogOpen,
      setOneTapOpen,
      deliverOpen,
      setDeliverOpen,
      languageOpen,
      setLanguageOpen,
      deliverTo,
      setDeliverTo,
      deliverGuess,
      loginOpen,
      setLoginOpen,
      loginReason,
      accountOpen,
      setAccountOpen,
      assistantOpen,
      setAssistantOpen,
      layers,
      openPageWindow,
      online,
      checkConnection,
    }),
    [
      cart,
      add,
      addMany,
      remove,
      dropLine,
      limitLines,
      stockChanges,
      clearCart,
      source,
      unavailable,
      removeUnavailable,
      saved,
      saveForLater,
      moveToCart,
      removeSaved,
      refreshCart,
      accountCart,
      cartReady,
      draftRead,
      whenCartSent,
      openingCheckout,
      discount,
      codesOn,
      coupons,
      priceFailed,
      notes,
      setNote,
      deliveryWish,
      setDeliveryWish,
      leftWith,
      cartOpen,
      customer,
      live,
      sessionReady,
      sessionUnknown,
      signIn,
      confirmEmail,
      startSession,
      signOut,
      checkSessionEnded,
      placedOrder,
      cartOrdered,
      cartNotOrdered,
      browseOpen,
      megaOpen,
      megaDrawerOpen,
      searchOpen,
      filtersOpen,
      dialogOpen,
      deliverOpen,
      languageOpen,
      setLanguageOpen,
      deliverTo,
      deliverGuess,
      loginOpen,
      setLoginOpen,
      loginReason,
      accountOpen,
      assistantOpen,
      layers,
      openPageWindow,
      online,
      checkConnection,
    ],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

/**
 * Reads the session and the address book: the customer, with the account's look applied (so it
 * follows the buyer to any device); null when signed out or when a read fails, and `known` tells
 * the two apart.
 */
async function readVisitor(): Promise<{
  readonly customer: CheckoutCustomer | null;
  readonly known: boolean;
}> {
  const session = await api.readSession();
  if (session.kind !== 'ok') return { customer: null, known: session.kind === 'signed-out' };
  const book = await api.listAddresses();
  if (book.kind !== 'ok') return { customer: null, known: false };
  const look = session.value.appearance;
  if (look?.palette) applyPalette(look.palette);
  if (look?.textSize) savePreference(TEXT_SIZE_COOKIE, 'textSize', look.textSize);
  return { customer: api.customerOf(session.value, book.value), known: true };
}

export function useStore(): StoreState {
  const state = useContext(StoreContext);
  if (!state) throw new Error('useStore outside StoreProvider');
  return state;
}

/**
 * Tells the shell that a page's window is open when it does not use `dialogOpen`, because it keeps
 * the page inert by itself (a native `<dialog>`, an enlarged photo): a promotion popup then never
 * opens under it. Outside the shell there is no popup, so there it does nothing.
 */
export function usePageWindow(open: boolean): void {
  const openPageWindow = useContext(StoreContext)?.openPageWindow;
  useEffect(() => (open ? openPageWindow?.() : undefined), [open, openPageWindow]);
}
