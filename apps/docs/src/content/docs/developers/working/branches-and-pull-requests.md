---
title: Branches and pull requests
description: The way of a change, from an empty branch to main.
reviewed: 2026-12-30
sources:
  - .github/pull_request_template.md
  - docs/process/speed-mode.md
  - .github/CODEOWNERS
---

Everything that reaches `main` goes through a pull request. This page shows the way of one change, and who looks at it.

## The way

1. **Start from today's `main`.**

   ```bash
   git fetch origin
   git switch -c feat/pickup-second-day origin/main
   ```

2. **Build one complete thing**: table, rule, endpoint, screen, tests, page of the guide. A half that nobody can use is not a good pull request.
3. **Commit** with a short sentence that starts with its kind:

   | Start | For |
   | --- | --- |
   | `feat:` | Something new |
   | `fix:` | Something was wrong |
   | `docs:` | Only text |
   | `test:` | Only tests |
   | `chore:` | Tools, versions |

   Example: `feat(ordering): remind the buyer on the second day of a pickup`.
4. **Check** once with `pnpm verify`, and see with `pnpm docs:touched` which pages of the guide your change makes old.
5. **Push and open the pull request:** `git push -u origin feat/pickup-second-day`, then follow the link that GitHub shows. The template asks four things: what changes, how you checked it, which pages of the guide you changed, and what must happen before the release. Write "nothing" where it is nothing.
6. **Watch CI**, and answer the reviews.
7. **Merge** when it is green, the reviews are done and the owner has agreed. We use a merge commit.

## Who looks at it

| Your change touches | Who |
| --- | --- |
| Anything | The QA engineer or the release manager: does it work, are the tests right? |
| Sign-in, permissions, payments, prices, certificates, AI, raw SQL | The security tester, always |
| Tables and migrations | The database designer |
| How something looks | The UI designer |
| The walls between modules | The CTO or the software architect |

These are roles in the team. To ask for one, name the role in the pull request and say what they should look at. What each one checks is written in `.claude/agents`.

A reviewer tells you what is wrong. You repair it.

## A larger decision

If your change decides something that others must follow for a long time, write a **decision record** in `docs/adr`: the situation, the decision and what follows from it. An accepted one is not rewritten. A new one replaces it. All of them are on [Decision records](/developers/architecture/reference/decision-records/).

If something is left for later, add it to the list in `docs/future-enhancements`, so that nobody has to remember it.

## Never in a commit

- A password, a key or a certificate. If it happens, treat the key as stolen: see [Incident response](/developers/operation/incident-response/).
- Real people's names, addresses or emails, also not in a test.
- A generated file, except where the folder says so.

## Example of a good text

> **What changes.** A buyer who has not collected an order gets one email on the second day.
>
> **How it was checked.** Rule and database tests for both Markets. Looked at the email in Mailpit at 375 pixels. Not tried with a real mail service.
>
> **Documentation.** Pickup orders (seller guide), Emails.
>
> **Before the release.** One migration. The worker first, then the API.

## If something goes wrong

| You see | What to do |
| --- | --- |
| A conflict with `main` | Take `main` into your branch, solve it, run the tests of both changes |
| Your migration has a lower number than one on `main` | See [Database, roles and migrations](/developers/architecture/database/) |
| `main` is red | Wait, or help to repair it. Do not merge |
