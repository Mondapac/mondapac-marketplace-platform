# ADR-0082: The Client Address from the Deployment's Own Proxy

**Status:** Accepted, 2026-12-31, on the security review of the production stack (Hassan, finding H1).
**Amends:** ADR-0037 decision 3 (one more source of a client address) and its rejected alternative "a header
of the nearest hop".
**Relates to:** ADR-0003, ADR-0054.

## Context
- Public pictures and the messages of other services (Stripe, couriers, Amazon SES, a mail program's one-click
  unsubscribe) reach the API straight through the reverse proxy, without a BFF that could sign the visitor's
  address (ADR-0037).
- The API then takes the socket's address, which is the proxy's. All visitors share one bucket of the rate
  limits: one of them can use up the limit of the pictures, and the webhooks, for everybody.

## Decision
1. **One more source.** `EDGE_CIDRS` names the proxy and `EDGE_CLIENT_ADDRESS_HEADER` the one header it writes.
   Both empty or unset: no edge, and ADR-0037 holds unchanged.
2. **The proxy is one address, not a network.** There is no key here, so the pinned address is the only proof.
   Each entry must be a /32 or a /128 and must lie outside `TRUSTED_BFF_CIDRS`; anything else refuses the start.
   The header name follows ADR-0037 decision 9 (lower case, none of the reserved names).
3. **The proxy overwrites the header** on every request, on every site it serves.
4. **Strict, no fallback.** Refusals answer `400 client-address.untrusted`, as in ADR-0037:

   | Situation | Reason |
   |---|---|
   | From the proxy, header absent / repeated / not exactly one address | `edge-missing` / `edge-repeated` / `edge-malformed` |
   | From the proxy, `x-client-address` present | `source-untrusted` |
   | From anywhere else, the edge header present | `edge-source-untrusted` |

5. An address from the edge is no BFF proof: routes that need a storefront key (`@AcceptsStorefrontOrigin`)
   still refuse it.

## Consequences
- Each visitor has an own bucket for pictures and messages.
- The proxy needs a fixed IP on the network it shares with the API (`docker-compose.prod.yml`).
- Whoever controls the proxy can claim any address, as a compromised BFF can (ADR-0037, accepted there).
- A second proxy in front (a CDN) needs its own decision: the first proxy would then write the CDN's address.

## Alternatives considered
- **Sign the header in the proxy too:** Caddy has no HMAC of its own; a plugin would mean an image we build and
  keep up to date.
- **`trust proxy` or a hop count:** refused in ADR-0037 for reasons that still hold.
- **Count in the proxy instead:** also a plugin, and a second place with limits.
