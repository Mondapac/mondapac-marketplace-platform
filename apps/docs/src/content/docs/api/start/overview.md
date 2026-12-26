---
title: Overview
description: How to call the API, what every request needs, and how errors look.
reviewed: 2026-12-26
sources:
  - apps/api/src/openapi.ts
  - apps/api/src/platform/market-context/market-id-header.ts
---

The API serves the buyer site and the panels. It is not an open API for other companies yet: there are no API keys.

The pages under **Addresses** are made from the code at every build, one group for each module. Each page belongs to one kind of caller: `admin` for the admin panel, `seller` for the seller panel, `site and own account` for everything the buyer site uses.

## What every request needs

- **A Market.** Send the header `x-market-id` with the code of the Market, for example `AU`. There is no default. Without it the answer is `400`. A few addresses, such as `/health`, take none.
- **A session**, when the address is not open to everybody. A sign-in sets a cookie, and the browser sends it back.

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

Every error has the HTTP status and a `code` that never changes with the language. Read the code, not the text. The same request without the header:

```bash
curl http://localhost:3000/catalog/categories
```

```json
{ "statusCode": 400, "code": "market.header-missing" }
```

| Status | Meaning |
| --- | --- |
| `400` | The request is not well formed |
| `401` | Nobody is signed in |
| `403` | The person is signed in, but may not do this |
| `404` | There is no such thing, or it belongs to somebody else |
| `409` | It has changed since you read it |
| `422` | A field is not accepted; the answer names the field |
| `429` | Too many requests. Wait, then try again |
| `503` | Not available right now. Try again shortly |
