// Types of backend.mjs for the TypeScript tests (the loader's client is plain JavaScript).
export interface ApiAnswer {
  readonly status: number;
  readonly body: unknown;
}
export interface ApiSession {
  request(method: string, path: string, body?: unknown): Promise<ApiAnswer>;
  ok(method: string, path: string, body?: unknown): Promise<unknown>;
}
export interface Buyer {
  readonly email: string;
  readonly password: string;
  readonly session: ApiSession;
  readonly addressId: string;
}
export interface Money {
  readonly amount: string;
  readonly currency: string;
}
export interface BuyerOrder {
  readonly orderId: string;
  readonly reference: string;
  readonly status: string;
  readonly paymentState: string;
  readonly total: Money;
  readonly sellerOrders: readonly unknown[];
  readonly pickupCodes?: readonly { readonly sellerId: string; readonly code: string }[];
}
export const MARKET: string;
export const BUYER_PASSWORD: string;
export function newBuyer(tag: string): Promise<Buyer>;
export function admin(): Promise<ApiSession>;
export interface CartLine {
  readonly lineId: string;
  readonly quantity: number;
  readonly unitPrice: Money;
}
export function cartLines(session: ApiSession): Promise<CartLine[]>;
export function onlyOrder(session: ApiSession): Promise<BuyerOrder>;
export function buyerOrders(session: ApiSession): Promise<BuyerOrder[]>;
export interface AdminOrder {
  readonly orderId: string;
  readonly reference: string;
  readonly paymentIntentId?: string | null;
  readonly paymentState: string;
  readonly total: Money;
}
export function adminOrder(orderId: string): Promise<AdminOrder>;
export function replayPayment(session: ApiSession, orderId: string): Promise<BuyerOrder>;
export function chargedAmount(orderId: string): Promise<{ amount: number; currency: string }>;
export function intentStatus(orderId: string): Promise<string | null>;
export function sellerSession(key: string): Promise<ApiSession>;
export interface OrderLine {
  readonly offerId: string;
  readonly variantId: string;
  readonly quantity: number;
}
export function offerLine(
  sellerKey: string,
  productName: string,
  quantity?: number,
): Promise<OrderLine>;
export function setRegularPrice(
  sellerKey: string,
  productName: string,
  amount: number,
): Promise<number>;
export function sellerSale(
  sellerKey: string,
  productName: string,
  bps: number,
): Promise<() => Promise<void>>;
export function paidOrderByApi(
  buyer: Buyer,
  lines: readonly OrderLine[],
  paymentMethod?: string,
): Promise<BuyerOrder>;
export function markReady(sellerKey: string, orderId: string): Promise<string>;
export function confirmPickup(
  sellerKey: string,
  sellerOrderId: string,
  code: string,
): Promise<{ status: number; code: string | null }>;
export interface PickupCode {
  readonly code: string;
  readonly attemptsLeft: number;
  readonly locked: boolean;
}
export function pickupCodeOf(session: ApiSession, orderId: string): Promise<PickupCode>;
export function resetLinkToken(email: string, since: number): Promise<string>;
export function signInStatus(email: string, password: string): Promise<number>;
