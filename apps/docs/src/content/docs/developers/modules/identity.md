---
title: identity
description: Accounts, sign-in, sessions, invitations, roles and the two-step code of every kind of user.
reviewed: 2026-12-31
covers:
  - module:identity
sources:
  - apps/api/src/modules/identity/contracts/identity.facade.ts
  - apps/api/src/modules/identity/domain/seller-access.ts
  - apps/api/src/modules/identity/domain/role.ts
---

`identity` answers two questions for the whole platform: **who is this** and **what may this person do**. It keeps no business data. The name of a store belongs to `sellers`, and the address of a buyer to `customers`.

## Main ideas

- <i class="i-user"></i> **Account.** One person of one kind in one Market. The kinds are admin, seller, customer and agent. The same email address can have a buyer account and a seller account; they are two accounts with two passwords.
- <i class="i-key"></i> **Session.** One sign-in on one device. The database keeps only a hash of its token.
- <i class="i-shield-check"></i> **Role.** A set of permissions. System roles come from the code, and admins and store owners can make roles of their own.
- <i class="i-lock"></i> **Two-step code.** An admin and an agent always need one to sign in. For a store it is optional at sign-in. Its most sensitive actions always ask for a code, and the owner can add more.
- <i class="i-store"></i> **Seller access.** Whether a store may sell: pending, approved, rejected or suspended. `identity` keeps the state, and `sellers` keeps the file on which it was decided.
- <i class="i-search"></i> **Seller panel visits.** An admin can look at the panel of an approved store ("Login as Seller", ADR-0088). The visit has its own tables and is view only: the guard refuses every change, and the gate refuses every use case without `whenActingAs: 'allow'`.

## What talks to it

- Each app signs its people in through its own endpoints: [admin](/api/reference/identity/admin/), [seller](/api/reference/identity/seller/), [site](/api/reference/identity/site/) and [agent](/api/reference/identity/agent/).
- Every use case of every module is checked against it. The platform code asks through an interface, so no module imports `identity` only to check a permission.
- Other modules read names, languages and email addresses through its facade. They never get a password or a code.

`identity` itself imports no other module. What it must tell others goes out as events, such as "seller access approved".

## Work in the background

The worker writes the roles of the code into the database, deletes sign-in data that is past its date, and removes buyer accounts whose email was never confirmed. It also sends the mails of `identity`: links, codes and invitations.

## Example

A store owner invites a colleague to help with orders:

1. The panel calls the endpoint for a team invitation. The use case checks that the owner may invite and may give this role. Nobody can give a permission they do not have.
2. The invitation is saved together with an event.
3. The worker hears the event and only then makes the link, puts its hash in the database and sends the mail.
4. The colleague opens the link and chooses a password. The account, the membership of the store and the role are saved together.

## When you change it

- The security tester reviews every change here. That is a rule of the project.
- A new permission is declared in the module that uses it, in `contracts/permissions.ts`. Then decide which system roles get it, in `infrastructure/seed/`.
- A use case that only reads may say `whenActingAs: 'allow'`, so that support can see its page. Without it, a visit gets `access.denied`. The checked-in list `access-declarations.json` shows the choice in review.
- A new kind of mail or event may never carry a link or a code. The worker makes those at the moment of sending.
- An answer never says whether an email address has an account.

## If something goes wrong

| You see | Look at |
| --- | --- |
| A new role is missing in a new database | The worker has not run yet. It seeds the roles |
| `access.denied` for a permission you just added | The role in the database is older than the code. Let the worker run once |
| A link in a mail does not work | It was used, is too old, or a newer one was sent |

How a request proves who sends it is on [Sign-in, roles and permissions](/developers/architecture/access/).
