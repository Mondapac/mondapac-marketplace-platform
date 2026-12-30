---
title: agents
description: People who bring stores to Mondapac. The way to join is built, the rest is on hold.
reviewed: 2026-12-30
covers:
  - module:agents
sources:
  - apps/api/src/modules/agents/domain/join-code.ts
  - apps/api/src/modules/agents/contracts/permissions.ts
offByDefault:
  switch: agents-enabled
  where: The settings of the Market. There is no screen for it yet
  before:
    - The owner decides that work on the agents goes on
---

An **agent** is a person outside Mondapac who brings stores and is paid a share. Only the first step is built: an agent can be invited and can join. Rates, referrals and statements are designed but not built, and the work is on hold. So this module is small.

## Main ideas

- <i class="i-key"></i> **Join code.** An admin gives out one code for one email address. The person needs both the code and the link that `identity` sends.
- <i class="i-user"></i> **Agent.** The profile, made when the person joins. Its account is in `identity`, as an account of the kind agent.

## What talks to it

- The [admin endpoint](/api/reference/agents/admin/) that gives out a code and takes it back. There is no screen for it in the admin panel yet.
- The agent portal, `apps/agent`, for the join form. Start it with `pnpm dev:agent` and open `http://agent.localhost:3004`.

The join form asks for the name, a password and the business number, and then for an authenticator app.

## Example

An admin gives out a code for `lee@example.com`. The code is shown once. Lee gets a mail with a link, opens it, and types the code. After the authenticator app is set up, `identity` opens the account. Then the profile and the event "agent joined" are saved together. If that second step fails, Lee signs in and finishes the join there. The code cannot be used a second time.

## When you change it

- Do not build more of it without a decision of the owner.
- What is planned is in `docs/modules/agents/notes.md` and in decision record 45.
- An agent never signs in to the admin or seller panel. The portal has its own address and its own session.
- A code is a secret. It is never in a log or an event.

## If something goes wrong

| You see | Look at |
| --- | --- |
| The code is refused | The module is off, or it was used, taken back or is too old, or the email address differs |
| No mail arrives | The worker does not run |
