---
title: The Market header
description: Why every request names a Market, how to send it, and which addresses need none.
reviewed: 2026-12-30
sources:
  - apps/api/src/platform/market-context/market-id-header.ts
  - apps/api/src/platform/market-context/market-context.guard.ts
  - apps/api/src/platform/market-context/no-market-context.decorator.ts
---

A **Market** is a country with its currency, taxes, languages and rules. The first one is Australia, with the code `AU`. Every request must say which Market it is about, because prices, stores and accounts belong to exactly one.

## Send it

```bash
curl -H 'x-market-id: AU' http://localhost:3000/catalog/categories
```

- Write the code in capital letters.
- Send it once. Two values are refused.
- Send it also when you are signed in. A session of one Market does not work in another.

There is no default. An answer for the wrong country would look right and be wrong, so the API asks instead.

## The errors

All three have the status `400`.

| Code | Meaning | What to do |
| --- | --- | --- |
| `market.header-missing` | There is no header | Add it |
| `market.header-invalid` | The value has the wrong form, for example `au` | Write `AU` |
| `market.not-hosted` | This server does not work for that Market | Look at `HOSTED_MARKETS` of the server |

## Addresses without it

- `/health` and `/health/ready`
- The messages of Stripe, the couriers and the mail service. For most of them the Market is in the address, for example `/payments/stripe/webhook/AU`

The [API reference](/api/reference/platform/site/) shows for each address whether it needs the header.

## In our own apps

A page in the browser never chooses the Market. The server of the app knows it from the web address, takes away what the browser sent and adds the right one. So nobody can look into another Market by changing a header. If you write a page, ask the app's own server at `/api/…`, not the API.

## Example

A new Market `NZ` starts on the same server.

1. The operator adds it: `HOSTED_MARKETS=AU,NZ`.
2. The apps get its web address in their list of hosts.
3. The same request with `x-market-id: NZ` now answers with prices in New Zealand dollars. No other part of the request changes.
