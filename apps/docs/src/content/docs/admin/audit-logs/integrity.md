---
title: Integrity
description: See whether somebody tampered with the audit log, and ask for a check.
reviewed: 2026-12-31
sidebar:
  order: 4
covers:
  - admin:/security/integrity
sources:
  - apps/admin/messages/en.json#audit-integrity
  - apps/admin/src/audit-integrity/**
---

The audit log says who did what. This page tells you whether somebody changed that log behind your back.

Every record gets a **seal** about 5 minutes after it is written. The seals hang together like the links of a chain. A record that is changed, added or taken away later no longer fits, and a **check** finds it.

- <i class="i-list-checks"></i> **Where:** open **Audit Logs**, then **Integrity**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `security.audit-integrity.view`. To ask for a check, the role also needs `security.audit-integrity.run`. Only a Platform Administrator can give them to a role.

## Read the state

The three cards at the top renew by themselves every 30 seconds.

| Card | What it says |
| --- | --- |
| **Last check** | What the newest checks found, and when they ran |
| **Sealing** | Whether new records still get their seal, and how many wait |
| **Copy outside the server** | Whether the log matches a copy that this server can't change |

A quick check runs every hour and looks at the newest records. A full check runs every day and looks at all of them.

**Last check found nothing** is about the moment of that check. It is not a promise about what came after it. So look at the time as well.

## Ask for a check

Select **Check now**. A full check starts within a minute, and the result shows on the page. This is useful after somebody worked on the server or the database.

You can ask for one check an hour, together with your colleagues. While the button is off, the text beside it says why and from when you can ask again. Asking is recorded in the audit log.

## Read the list of checks

| Column | What it says |
| --- | --- |
| **When** | When the check started, in your own time zone |
| **Type** | **Quick check** or **Full check** |
| **Result** | **Nothing found**, **Problem found**, **Not finished** or **Running** |
| **Started by** | **Schedule**, or the person who asked |
| **Records** | How many records it looked at |
| **Findings** | How many problems it saw |

- **Views:** **Problems**, **Not finished** and **Started by staff**.
- **Search:** the whole ID of a check or a record, or the number of a record in the chain.
- **Filter:** by time, type, result, who started it, the copy outside, the kind of finding or its severity. You can save filters under a name. To share one, the role needs `security.audit-integrity-saved-filter.share`.
- The list starts with the last 30 days. Remove **When** to see all checks.

A check that did not finish says nothing about the records it did not reach. It is never a good result.

## Read one check

Select a check. It opens beside the list with its findings, the most serious first.

A check lists every finding that was open while it ran, also one that another check found.

- **S1 · Critical:** the log may have been changed.
- **S2 · High:** sealing or checking needs a person.
- **S3 · Medium:** a record to look at, for example one that arrived late.
- **Still open** or **No longer found:** how the finding stands now.
- **Show the record in Activity** and **Open the alert** lead to the record and to its alert.

## Export checks to a file

1. Select the checks. For everything the filters match, select all on the page, then **Select all matching**.
2. Select **Bulk action**, then **Export**.
3. Choose **CSV** or **XLSX**, then select **Export**.
4. Enter the code from your authenticator app.

The file has the checks and how many findings each one had, not the findings themselves. Times are in UTC. One file holds up to 10,000 checks. Every export is recorded.

## Example

Nadia gets an alert: "The audit log may have been changed". She selects **Open Integrity** in the alert and sees the checks with problems. The newest one says **Problem found**. She opens it and reads "A record no longer matches its seal", with the number of the record. She calls the technical team at once, and nobody changes anything on the server until they have looked.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **The audit log may have been changed** | A check found a critical problem | Call your technical team now. Leave the server as it is |
| **No full check yet** | No full check has finished yet, or none since the copy outside the server was set up. One runs every day | If it stays for more than a day, tell your technical team |
| **Problem no longer found** | The last check found a problem that is not open any more | Wait for the next check. It runs within the hour |
| **Check overdue** | No check finished in time. The worker on the server may be down | Ask your technical team to look at the worker |
| **Behind** or **Stopped** on **Sealing** | New records don't get their seal | Ask your technical team to look today |
| **Not set up** on **Copy outside the server** | There is no copy yet. Somebody with full access to the database could change records and seals together | Ask your technical team to set up the copy |
| **Not known** | The page could not read the state | Wait a minute. It tries again by itself |
| **Check now** is off | A check is already asked for, or the last one was less than an hour ago | Read the text beside the button |
| **Enter a whole ID, or a number of a record in the chain.** | The search takes no other words | Use a filter instead |
