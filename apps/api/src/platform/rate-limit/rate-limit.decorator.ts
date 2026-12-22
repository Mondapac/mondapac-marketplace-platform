import { Reflector } from '@nestjs/core';

/**
 * The limit classes of the generic per-origin rate limiter (identity design 6.8), each with its
 * own counter per origin and its own per-minute limit in the Market's `requestLimits`:
 *
 * - `anonymous-identity`: anonymous `identity` routes (sign-up, sign-in, reset requests), the
 *   ones that hash a password or send a mail. 20 a minute for AU.
 * - `public-media`: the anonymous buyer photo route, which a product page or a 24-card page
 *   requests dozens of times a view. 1500 a minute for AU.
 * - `public-search`: the anonymous storefront text search (`GET search/products`, `GET
 *   search/stores`), which reads up to 20,001 index rows a call for its counts (Hassan L-3 on
 *   search 1a). Lower than the default, so it can be tuned apart from every other route.
 *   120 a minute for AU.
 * - `public-catalogue`: the anonymous buyer-site translation catalogue (`GET languages/catalogue`
 *   routes, ADR-0057 decision 10): the site reads it at most once per few seconds per instance,
 *   but each body is large, so its limit is tuned apart from the default. 120 a minute for AU.
 * - `public-showcases`: the anonymous storefront showcases read (`GET search/showcases`): one call
 *   per page view answers up to 8 showcases, from a 30-second server cache, so it is tuned apart
 *   from the text search (design v5 section 8; Hassan, design review better 1). 240 a minute for AU.
 * - `default`: every other market-scoped route. 300 a minute for AU.
 *
 * A new class names its store in `RATE_LIMIT_STORE_OF` (ADR-0054; it does not compile until it
 * does). Every class, in either store, also needs a migration that widens
 * `rate_limit_counters_key_check` (docs/design/data/platform.md section 12), or its requests fail
 * closed with 503 whenever it is counted in PostgreSQL: always for a PostgreSQL class, and for a
 * Redis class under the rollback switch `RATE_LIMIT_STORE=postgres` or without `REDIS_URL`
 * (ADR-0054 amendment of 2026-11-26).
 */
export const RATE_LIMIT_CLASSES = [
  'anonymous-identity',
  'public-media',
  'public-search',
  'public-catalogue',
  'public-showcases',
  'default',
] as const;
export type RateLimitClass = (typeof RATE_LIMIT_CLASSES)[number];

/** The metadata of {@link RateLimit}; read only by the rate-limit guard. */
export const RATE_LIMIT_CLASS = Reflector.createDecorator<RateLimitClass>();

/**
 * Puts a controller, or one of its routes, in a limit class of the generic per-origin rate
 * limiter. A route without it is in `default`; a route's own class wins over its controller's.
 * It can only choose between the configured limits, never switch the limiter off.
 */
export function RateLimit(limitClass: RateLimitClass): ClassDecorator & MethodDecorator {
  return RATE_LIMIT_CLASS(limitClass);
}
