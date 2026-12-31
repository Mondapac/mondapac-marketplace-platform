import { SetMetadata } from '@nestjs/common';
import type { Population } from '@mondapac/shared-kernel';

/** The metadata key of {@link RoutePopulation}; read only through {@link routePopulationOf}. */
export const ROUTE_POPULATION = 'mondapac:route-population';

/** The metadata key of {@link ReadsSession}. */
export const READS_SESSION = 'mondapac:reads-session';

/**
 * The population a controller serves (identity design 6.4; Ali's ruling of 2026-10-08): the
 * actor guard checks an unsafe request's `Origin` against `allowedOrigins[population]` and, on a
 * route marked {@link ReadsSession}, reads only the session cookie of this population. Required
 * on every market-scoped controller, on the class only: the start-up check
 * (`route-population.check.ts`) refuses to boot when a market-scoped controller lacks it or a
 * method carries it, so one route can never use another population's allow-list.
 */
export function RoutePopulation(population: Population): ClassDecorator {
  return SetMetadata(ROUTE_POPULATION, population);
}

/**
 * Marks a controller, or one of its routes, as reading the session of the controller's
 * population (the class's {@link RoutePopulation}; it takes no population of its own, so the two
 * can never differ). A route without it reads no session: its actor is the Market's anonymous
 * actor, whatever cookie the request carries (sign-in, sign-up and reset requests). Using it
 * without a `@RoutePopulation` on the class fails the start-up check.
 */
export function ReadsSession(): ClassDecorator & MethodDecorator {
  return SetMetadata(READS_SESSION, true);
}

/** The population a controller class declares itself (never a parent's or a method's). */
export function routePopulationOf(controller: object): Population | undefined {
  return Reflect.getOwnMetadata(ROUTE_POPULATION, controller) as Population | undefined;
}

/** The metadata key of {@link OpenToActingAs}. */
export const OPEN_TO_ACTING_AS = 'mondapac:open-to-acting-as';

/**
 * The only routes with an unsafe method that an admin inside a seller's panel may call ("Login as
 * Seller", SEL-08, ADR-0088), as `METHOD path`: they may look at everything else, never change it.
 * The start-up check refuses the decorator anywhere else.
 */
export const OPEN_TO_ACTING_AS_ROUTES: ReadonlySet<string> = new Set([
  'POST identity/seller/sign-out',
]);

/** Lets an acting admin call this one unsafe route: closing the panel. */
export function OpenToActingAs(): MethodDecorator {
  return SetMetadata(OPEN_TO_ACTING_AS, true);
}

/** The metadata key of {@link AcceptsStorefrontOrigin}. */
export const STOREFRONT_ORIGIN = 'mondapac:storefront-origin';

/**
 * The only routes that may carry {@link AcceptsStorefrontOrigin}, as `METHOD path` (john's
 * decision of 2026-10-20 on PR #442, Hassan's conditions): the seller sign-up form, with a password
 * or with an emailed code, and its "send it again" live on the storefront. The start-up check refuses the decorator anywhere else.
 */
export const STOREFRONT_ORIGIN_ROUTES: ReadonlySet<string> = new Set([
  'POST identity/seller/sign-up',
  'POST identity/seller/sign-up/code',
  'POST identity/seller/verification-email',
]);

/**
 * Lets one anonymous seller route also accept an unsafe request from the storefront (the
 * Market's `customer` origins), without adding the storefront to the seller list: the request
 * must carry `Sec-Fetch-Site: same-origin`, an `Origin` on the customer list, and a client
 * address proved by a BFF (ADR-0037). On a method only, of a `seller` controller, on a route of
 * {@link STOREFRONT_ORIGIN_ROUTES}, never with {@link ReadsSession} (start-up check).
 */
export function AcceptsStorefrontOrigin(): MethodDecorator {
  return SetMetadata(STOREFRONT_ORIGIN, true);
}
