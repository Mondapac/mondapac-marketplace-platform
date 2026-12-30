---
title: Overview
description: How to call the API, what every request needs, and how errors look.
reviewed: 2026-12-30
sources:
  - apps/api/src/openapi.ts
  - apps/api/src/platform/market-context/market-id-header.ts
---

The API serves the buyer site and the panels. It is not an open API for other companies yet: there are no API keys.

The pages under **Endpoints** are made from the code at every build, one group for each module. Each page belongs to one kind of caller: `admin` for the admin panel, `seller` for the seller panel, `site and own account` for everything the buyer site uses.

## What every request needs

- **A Market.** Send the header `x-market-id` with the code of the Market, for example `AU`. There is no default. Without it the answer is `400`. A few endpoints, such as `/health`, take none. See [The Market header](/api/start/market/).
- **A session**, when the endpoint is not open to everybody. A sign-in sets a cookie, and the browser sends it back. See [Sign-in and permissions](/api/start/sign-in/).

## Try it

With the platform running on your computer (see [Local setup](/developers/get-started/local-setup/)):

```bash
curl -H 'x-market-id: AU' http://localhost:3000/catalog/categories
```

The answer is JSON. This is the start of one, shortened:

```json
{
  "locale": "en",
  "categories": [{ "slug": "meat", "name": "Meat", "depth": 0, "liveProductCount": 9 }]
}
```

## Errors

Every error has the HTTP status. Those that the API gives on purpose also have a `code` that never changes with the language. An unknown path or an unexpected fault may have only the status. Read the code, not the text. Some errors add `details`, for example the fields that are wrong. The same request without the header:

```bash
curl http://localhost:3000/catalog/categories
```

```json
{ "statusCode": 400, "code": "market.header-missing" }
```

| Status | Meaning |
| --- | --- |
| `400` | The request is not well formed, or a field is not accepted. `details.fields` names it |
| `401` | Nobody is signed in |
| `403` | The person is signed in, but may not do this |
| `404` | There is no such thing, or it belongs to somebody else |
| `409` | It has changed since you read it |
| `422` | The form is right, but the content is refused, for example a picture that is too small |
| `413`, `415` | The body is too large, or it is not JSON |
| `429` | Too many requests. See [Limits](/api/start/limits/) |
| `503` | Not available right now. Try again shortly |

An answer you did not expect? Note its header `x-correlation-id`. With it, the team finds the request in the log.

## Versions

The endpoints have no version number. The apps and the API come from the same repository and are released together, the API first. So a change follows two rules:

- A new field may appear at any time. Ignore what you do not know.
- A field is taken away only after no app reads it.

If you write a script against the API, look at the reference again after each release.

## Amounts, times and ids

- Money is a whole number of the smallest unit, as a text, with its currency: `{ "amount": "4250", "currency": "AUD" }` is $42.50. A field that ends in `Minor` is the number alone; its currency is beside it.
- A moment is in UTC: `2026-12-30T09:00:00Z`. Show it in the time zone of the store or the person.
- An id is a long text with no meaning. Do not take it apart, and do not guess the next one.
