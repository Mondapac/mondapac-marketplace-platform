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
export interface BuyerAddress {
  readonly line1: string;
  readonly suburb: string;
  readonly postcode: string;
}
export function newBuyer(tag: string, address?: BuyerAddress): Promise<Buyer>;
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
/** A seller's discount code, a percentage off their part of the cart; answers how to end it. */
export function sellerCode(
  sellerKey: string,
  code: string,
  bps: number,
): Promise<() => Promise<void>>;
export function courierOrderByApi(
  buyer: Buyer,
  lines: readonly OrderLine[],
  paymentMethod?: string,
): Promise<BuyerOrder>;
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
export function confirmLinkToken(email: string, since: number): Promise<string>;
export function signInCode(email: string, since: number): Promise<string>;
export function sellerAccount(key: string): { readonly email: string };
export function signInStatus(email: string, password: string): Promise<number>;
export function adminAccount(): { readonly email: string; readonly password: string };
export function adminCode(): Promise<string>;
export function acceptPart(sellerKey: string, orderId: string): Promise<string>;
export interface CourierPart {
  readonly sellerOrderId: string;
  readonly fleet: string;
  readonly progress: string;
  readonly carrierStatus: string | null;
  readonly carrierReference: string;
}
export function courierOf(orderId: string): Promise<CourierPart[]>;
export function bookedCourier(orderId: string, sellerOrderId: string): Promise<CourierPart>;
export interface AdminOrderPart {
  readonly sellerOrderId: string;
  readonly reference: string;
  readonly fulfilment: string;
  readonly deliveryAttention: string | null;
  readonly deliveredAt: string | null;
}
export function adminOrderWhen(
  orderId: string,
  check: (view: AdminOrder & { readonly sellerOrders: readonly AdminOrderPart[] }) => boolean,
  what: string,
): Promise<AdminOrder & { readonly sellerOrders: readonly AdminOrderPart[] }>;
export type FleetStatus = 'QUEUED' | 'ASSIGNED' | 'ON_ROUTE' | 'DONE' | 'CANCELLED' | 'LOST';
export function fleetReports(carrierReference: string, status: FleetStatus): Promise<number>;
