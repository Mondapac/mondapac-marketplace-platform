---
title: Sign-in and permissions
description: Sign in through the API, send a request that changes something, and answer when a new code is asked for.
reviewed: 2026-12-30
sources:
  - apps/api/src/modules/identity/presentation/customer-session.controller.ts
  - apps/api/src/platform/call-context/**
  - apps/api/src/platform/authz/step-up.guard.ts
---

Many addresses need a person who is signed in. This page shows the way with a buyer account on your own computer. How it works inside is on [Sign-in, roles and permissions](/developers/architecture/access/).

## 1. Sign in

```http
POST /identity/customer/sign-in
x-market-id: AU
content-type: application/json

{ "email": "buyer@example.com", "password": "…" }
```

The answer is `200`:

```json
{ "code": "signed-in", "csrfToken": "…" }
```

It also sets a cookie. Keep both. The cookie says who you are, and a script on a page cannot read it.

## 2. Read something

Send the cookie back, and the Market as always. A browser does this by itself.

```http
GET /identity/customer/session
x-market-id: AU
cookie: …
```

The answer has the account, the end of the session, and `csrfToken` again. So a page that was loaded anew can get it back.

## 3. Change something

For `POST`, `PUT`, `PATCH` and `DELETE`, send the token in a header as well:

```http
POST /identity/customer/sign-out
x-market-id: AU
cookie: …
x-csrf-token: …
```

Without it the answer is `403` with `request.csrf`. The reason: another website could make your browser send the cookie, but it cannot know the token.

## Four groups, four doors

| Who | Sign-in starts at |
| --- | --- |
| Buyer | `/identity/customer/` |
| Seller | `/identity/seller/` |
| Admin | `/identity/admin/` |
| Marketer | `/identity/agent/` |

A seller or an admin with two-step sign-in gives a code as a second step. The addresses of sellers, admins and marketers answer only to the server of their own app, not to a script from outside. To try them, use the panel.

## When a new code is needed

Some actions want a fresh two-step code, even if you signed in a minute ago. Example: an admin removes the key of a courier.

1. The request answers `403`:

   ```json
   {
     "statusCode": 403,
     "code": "second-factor.required",
     "details": { "actionKey": "settings.connections.change" }
   }
   ```

2. Ask the person for the code of their app, and send it with the same `actionKey` to `/identity/admin/step-up/verify`. For a seller it is `/identity/seller/step-up/verify`.
3. Send the first request again, unchanged.

The proof is only for this session and this action, for a few minutes. Some actions use it up, so the next one asks again.

If the answer is `second-factor.enrolment-required`, the person has no two-step sign-in yet and must set it up first.

## The errors

| Status and code | Meaning | What to do |
| --- | --- | --- |
| `401` `credentials.invalid` | Email or password is wrong. It does not say which | Ask again |
| `401` `access.unauthenticated` | Nobody is signed in | Sign in |
| `401` `session.invalid` | The session has ended | Sign in again |
| `403` `request.csrf` | The token is missing or wrong | Read the session again, then repeat |
| `403` `access.denied` | The role lacks the permission | [Which permission?](/developers/architecture/reference/permissions/) |
| `403` `access.seller-not-approved` | The shop is not approved yet | Wait for the approval |
| `404` | It does not exist, or it belongs to somebody else | Check the id |
| `503` `access.unavailable` | The rights could not be read | Try again shortly |

## There are no keys for other programs

The API has no keys for other companies. It serves our own apps. An `Authorization` header is refused.
