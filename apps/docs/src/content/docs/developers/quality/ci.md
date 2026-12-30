---
title: CI
description: What GitHub checks for every pull request, how to read a red result, and what never to do.
reviewed: 2026-12-30
sources:
  - .github/workflows/ci.yml
  - .github/workflows/storefront-e2e.yml
  - .github/workflows/stripe-test.yml
---

CI is the computer at GitHub that runs all checks for each pull request. A change is merged only when it is green. A complete run takes about half an hour.

## The parts

| Part | What it does |
| --- | --- |
| Verify | Types, module boundaries, migrations, the build, a start of the API and the worker |
| Lint | Code rules and form, in three parts |
| API tests | In five parts |
| Package tests | The apps and the shared packages |
| Database tests | In three parts |
| Operational test data loader | Fills an empty platform with sample data through the API |
| Documentation is current | The pages your change touches |

The parts run side by side, so you see each result by itself. Other runs are separate: the whole buyer site in a browser, the tests with Stripe in test mode, and the tests with a real AI model.

## Which version of Node.js

A pull request runs with the version in `.nvmrc`. On `main`, a second run uses the oldest version we allow.

## When it is red

1. Open the part that is red and read the **first** error, not the last.
2. Run the same thing on your computer, only for that file:

   ```bash
   pnpm --filter @mondapac/api test:db reviews
   ```

3. Fix the cause, run it again, then push once.

A new push stops the older run of the same pull request. So collect your fixes and push once, not five times.

## Example

"Database tests, part 2" is red with `permission denied for table reviews`. The part is not important. The name of the table is: the new migration has no `GRANT`. You add it, run `pnpm db:check-reversible` and the database test of reviews, and push.

## What we never do

- Skip or delete a test to get green.
- Change the workflow so that an error is not seen.
- Press "Re-run" and hope. A test that is red now and then has a cause, and somebody must own it.
- Merge something else while `main` is red. Only the fix for it goes in.

## If something goes wrong

| You see | Look at |
| --- | --- |
| "Documentation is current" is red | It names the pages. Correct them, or renew `reviewed` |
| "Package tests" says a screen has no page | A new screen needs a page in the guide |
| The run was cancelled | There is a newer push, or on `main` a newer commit |
| Green on your computer, red here | A file you forgot to commit. Look at `git status` |
