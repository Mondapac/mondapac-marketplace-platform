---
title: Limits
description: What the API does when there are too many requests, or when one is too large.
reviewed: 2026-12-30
sources:
  - apps/api/src/platform/rate-limit/rate-limit.decorator.ts
  - apps/api/src/platform/rate-limit/rate-limit.guard.ts
  - apps/api/src/configure-app.ts
---

The API counts requests, so that one caller cannot slow the store down for all the others. A normal page never meets this limit. A script or a loop may.

## Too many requests

The answer is `429`. It says how long to wait, in the header and in the body:

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 12
```

```json
{
  "statusCode": 429,
  "code": "request.throttled",
  "details": { "retryAfterSeconds": 12 }
}
```

What a program should do:

1. Stop. Do not repeat at once: refused requests count as well.
2. Wait as many seconds as `Retry-After` says.
3. Try again once. If it is refused again, wait longer each time.
4. Tell the person in simple words: "Too many attempts. Try again in 12 seconds."

## What is counted together

Each endpoint belongs to a group, for example search, pictures or sign-in. Most others share one group. A busy search therefore does not stop the checkout. The numbers are settings of the Market. We do not publish them, because they also protect accounts.

Sign-in, codes and forms have further limits of their own.

## Too large

| What | Answer |
| --- | --- |
| A JSON body over 64 KB | `413` `request.body-too-large` |
| A picture or document that is too large | A code that starts with `file.` |
| A body that is not JSON | `415` `request.body-unsupported` |
| Broken JSON | `400` `request.body-malformed` |

Endpoints that take a file or a long text accept more. Their page in the reference says how much.

## Long lists

A list comes in pages. Ask for the next page only when you need it, and ask for a filter instead of reading everything. To get a whole list from a panel, use its export: it is made for that.

## Do not send it twice

If a request that changes something gets no answer, you do not know whether it worked. First read the thing again. Endpoints that move money or credit take a key from you: send the same key again, and it happens only once.

## Example

A script reads 500 products, one by one, and gets `429` after some time. The better way: ask for the list with a filter, 50 at a time, one page after the other. That is ten requests instead of 500.

## If something goes wrong

| You see | Look at |
| --- | --- |
| `429` for all people of one office at the same time | They share one IP address. Tell the operator |
| `429` on your computer at once | A loop in your page. Look at the network view of the browser |
| `503` for every endpoint of one group | The counting in the database does not work. For sign-in and forms the API then refuses, it does not guess |
