---
title: Security alerts
description: Read a security alert, tell the others that you are on it, and close it when it is handled.
reviewed: 2026-12-31
sidebar:
  order: 1
covers:
  - admin:/security
  - admin:/security/alerts
  - admin:/security/alerts/[alertId]
sources:
  - apps/admin/messages/en.json#security-centre
  - apps/admin/src/security/**
---

The platform watches for unusual things, such as many failed sign-ins on one account. When a rule finds something, it opens an alert here and tells the people on call.

- <i class="i-lock"></i> **Where:** in the menu of the admin panel, open **Audit Logs**, then **Security**.
- <i class="i-users"></i> **Who can use it:** to see alerts, the role needs `security.centre.view`. To act on them, it needs `security.alerts.respond`.

![The Security alerts with the number of live alerts of each severity and the list](../../../../assets/admin/rest/security-alerts.webp)

## How urgent it is

| Severity | How the team hears about it |
| --- | --- |
| **S1 · Critical** | By email at once, day and night. The next person is contacted until somebody acknowledges, for a limited time. After that no more messages go out, so look at this page too |
| **S2 · High** | By email in business hours |
| **S3 · Medium** | In the daily digest |
| **S4 · Low** | In the weekly report |

The list renews itself every 30 seconds. **Rules ran** says when the rules last looked.

## Alerts about the audit log itself

The system checks every hour that nobody changed the audit log. Three alerts come from these checks:

| Alert | What it means | What to do |
| --- | --- | --- |
| **The audit log may have been changed** (S1) | A record was changed, removed or added outside the system | Tell the technical team at once. Do not delete or repair anything. The alert comes again every day until a full check no longer finds the problem |
| **Sealing or checking the audit log needs a person** (S2) | The protection of the log stands still, or a check could not finish | Tell the technical team the same day |
| **An audit record arrived late or has an unusual form** (S3) | One record is unusual. Mostly it is harmless | Ask the technical team to look at it |

## Handle an alert

1. Open the alert and read what happened, when, and which account or address it is about.
2. Select **Acknowledge**. The others see that you are on it, and no more messages go out.
3. Look into it. Compare the events with what the person says. Ask them on a channel you already know, not by answering the message that raised the doubt.
4. Do what is needed, for example [turn off an admin](/admin/settings/admins/) or pause a seller.
5. Select **Resolve**, choose the outcome and write what you did.

**A resolved alert is final.** It cannot be opened again or changed. If the same thing happens again, a new alert comes.

| Outcome | When to choose it |
| --- | --- |
| **Contained** | It was real, and it has been stopped |
| **False positive** | Nothing was wrong |
| **Duplicate** | Another alert is about the same thing |
| **Accepted risk** | It is real, and you decided to live with it |

Only some people may resolve a critical alert. Their names stand on [On call](/admin/audit-logs/on-call/).

If your role may open the [audit log](/admin/audit-logs/activity/), **Audit log** at the top lists what was done to this alert. When the alert is about an account, **Audit log of this account** lists what that person did.

Do not write passwords, codes or private details of customers in the note.

## Example

At 14:05 an alert opens: many failed sign-ins on the account of an admin, Sara. Tom acknowledges it and calls her. She has a new phone and typed an old password many times. Tom chooses **False positive** and writes "Sara confirmed by phone, new device". If she had known nothing about it, he would have selected **Deactivate account…** on [Admins](/admin/settings/admins/), which signs her out at once. Then he would have ended the alert as **Contained**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| "No on-call roster is set up. Alerts are not being sent." | Nobody gets a message, and critical alerts cannot be resolved | Tell the technical team at once, and look at this page yourself until it is solved |
| "The security rules have not run" for some minutes | A background job stands still | Tell the technical team |
| "Couldn't refresh. Showing alerts as of …" | There is no connection for the moment | Wait. The page tries again by itself |
| "… resolved this alert" while you were writing | A colleague was faster | Your note was not saved. Select **Copy your note** if you need it |
