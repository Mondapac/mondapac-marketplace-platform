---
title: On call
description: See who answers security alerts this week, and who is contacted next.
reviewed: 2026-12-30
sidebar:
  order: 2
covers:
  - admin:/security/on-call
sources:
  - apps/admin/messages/en.json#security-centre
  - apps/admin/src/security/**
---

One person is on call each week. This page says who it is now, who comes next, and who hears about which alert.

- <i class="i-lock"></i> **Where:** open **Audit Logs**, then **Security**, and choose **On call**.
- <i class="i-users"></i> **Who can use it:** admins whose role has `security.centre.view`.

![The On call page with the person of this week and the order of contact](../../../../assets/admin/rest/on-call.webp)

## Read the page

- **On call now:** the person of this week, and when they hand over.
- **Incident commander** and **Security owner:** the people who lead when something serious happens. One of them resolves critical alerts.
- **Critical escalation:** the order in which people are contacted until somebody acknowledges. The messages stop after a limited number of steps, also when nobody has acknowledged.
- **Rotation:** the coming weeks.
- **Who hears what:** the severity, the people, the time and the channel. For now only email is sent.

Outside business hours only critical alerts are sent. The others wait for the next business day.

The page shows names only. Phone numbers and addresses stay on the server.

## Change the roster

You cannot change it here. Ask the technical team, and tell them the week and both names. Then look here to see whether it is right.

## Example

Tom is on call next week but goes on holiday. He agrees with Nadia that she takes his week, and asks the technical team to change it. On Friday he opens **On call** and sees her name under **Rotation**.

## If something goes wrong

| What you see | Why | What to do |
| --- | --- | --- |
| **Nobody** under **On call now** | The roster has a gap | Ask the technical team to fill it today |
| **No roster on the server** | The roster was never set up | Nobody gets a message about alerts. Ask the technical team at once |
