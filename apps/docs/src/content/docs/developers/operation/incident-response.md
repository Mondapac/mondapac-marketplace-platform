---
title: Incident response
description: What to do, in order, when something is badly wrong or somebody may have got in.
reviewed: 2026-12-30
sources:
  - docs/security/incident-response.md
  - docs/security/README.md
  - docs/security/on-call-handbook.md
  - docs/security/runbooks/*.md
---

Something is wrong: a key is public, an admin account does strange things, buyers see the data of others. This page is for the first person who notices, and for the one on call. Stay calm and go step by step.

## The first ten minutes

1. **Say it.** Tell the person on call by phone. **Security › On call** in the admin panel says who that is. If you cannot open the panel, call the person who leads your team. It is better to call once too often.
2. **Write down** the time and what you saw. Do not write down passwords, keys or whole customer records.
3. **Delete nothing.** Logs and strange rows are evidence. Copy the logs to a private place before you restart anything, but do not wait with that if harm is still going on.
4. **Say how bad it is.** If you are not sure between two levels, take the higher one.

| Level | Example | When |
| --- | --- | --- |
| S1 | Data has leaked, a key that moves money is public | Now, also at night |
| S2 | Many failed sign-ins, an unknown script on the payment page | Within one hour, in working time |
| S3 | A serious hole in a package we use | The same working day |
| S4 | Single failed sign-ins | In the weekly review |

## The six phases

1. **Detect.** Somebody or something notices. Open an incident log: a private document, never in the repository. A form for it is in `docs/security/incident-response.md`.
2. **Triage.** What is it, how bad, who leads? One person leads, and everybody knows who.
3. **Contain.** Stop it from growing. This comes before you understand everything.
4. **Eradicate.** Remove the cause.
5. **Recover.** Back to normal, and watch closely for at least a day.
6. **Review.** Within five working days: what happened, what helped, what do we change? Nobody is blamed.

## What you can do at once

| Need | Where |
| --- | --- |
| Stop an admin account and end its sessions | **Settings › Admins**, open the person |
| Stop a buyer account | **Customers**, open the person |
| Stop a store | **Sellers**, open the store, **Suspend** |
| Stop a leaked service key | **First cancel it at the service itself**, for example in the Stripe Dashboard. Then **Settings › Connections**, the service, **Remove key**, **It leaked** |
| Pause store credit | **Settings › Customer wallet** |
| Turn all AI off | **Settings › AI Gateway**, **Stop all AI**. For the whole server, see below |
| Hold the money of a store | **Sellers**, open the store, tab **Money**, then **Place hold** at **Payout holds** |

Removing a key here does not stop the person who has it. Only the service can do that. If the key was also in the environment of the server, delete it there too. If a service has several keys, the buttons say **Remove keys** and **A key leaked**.

To turn AI off for a whole server, set `AI_KILL_SWITCH=true` for the API and the worker. Then create the containers again with `up -d`, because `restart` keeps the old values. In the staging setup, write it into `.env.production`. If you added a `worker`, check that `- AI_KILL_SWITCH` is under its `environment` in `docker-compose.prod.yml` too.

Do only what you may do in your role. Each step in the panel is written to the audit log. Write a step on the server or at another company into the incident log yourself: who, why and what.

## Example: a Stripe key was committed

1. 09:02: a developer sees the key in a pull request and calls the person on call. It is S1.
2. 09:06: the key is made invalid in the Stripe Dashboard. Not "after the meeting", and not "first look whether anybody used it".
3. 09:10: under **Settings › Connections** the old key is removed with **It leaked**, and a new one is entered. A test payment works.
4. 09:20: somebody reads the log at Stripe for the time the key was public.
5. The commit stays in the history. That does not matter: the key is dead. Rewriting the history would not have helped.
6. Next day: the review. How did the key get into the code, and what stops it next time?

## The prepared plans

For common cases there is a plan with exact steps in `docs/security/runbooks`:

- A leaked key or password
- An admin account that somebody else uses
- Data of customers was seen by the wrong person
- Stolen cards and false refunds
- Many attempts to guess passwords
- An unknown script on a page
- A hole in a package we use

If personal data may be involved, tell the owner at once. The law can demand a message to the authority and to the people, and the time starts when we suspect it. The steps are in `docs/security/oaic-notifiable-data-breaches.md`.

## Talk about it

- Inside: only in the incident log and with the people who help. Not in an open chat.
- Outside: only the owner decides what is said to customers, stores and the press.
- If somebody from outside reports a hole, thank them, ask for details, and do not argue.

## Practise

Four times a year the team plays through one plan. The question is always the same: would we have found the phone number, the switch and the right person in ten minutes?
