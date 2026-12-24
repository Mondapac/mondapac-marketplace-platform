# memberships: seller plans and entitlements (membership M1, small, no payments)

Speed mode (CLAUDE.md): no G1/G2 or design document. Source: the membership plan design
(`membership-plan-fa.html`, section 9 row M1) and the seller assistant design v5 section 13 (owner
decision Q4 of 25 Nov 2026: the assistant only for higher seller plans, set in the admin panel,
pilot sellers by admin override). The owner said «ساخت» for the seller assistant on 7 Dec 2026;
this module is its build phase M, the prerequisite of assistant PR 1.

## What the code does

- The seller plans of M1 are a registry in code (`SELLER_PLANS`): Starter (the default), Pro,
  Business. The plan builder (next section) holds them as data; the registry is what its seed starts
  from and what today's admin page lists.
- `memberships.plan_entitlements`: what a plan gives per entitlement key in a Market (today only
  `assistant.seller`). No row: the plan has no such entitlement (off). The value is a JSON object
  checked in code (`parseAssistantSeller`): `enabled`, messages per month for the whole seller team,
  price-list files per month, rows per file (at most 2,000), the assistant features and the daily
  AI spend cap in micro US dollars (the AI gateway's unit).
- `memberships.seller_plans`: the plan an admin put a seller on, with a reason. No row: the default
  plan. M3 will also change it from billing.
- `memberships.overrides`: an admin gives one seller an entitlement value until an end date (1 hour
  to 366 days ahead), with a reason: the assistant's pilot sellers and assisted onboarding. An open
  override (not ended, end date ahead) wins over the plan. One open override per seller and key; an
  admin may end it early; a trigger keeps an ended override from changing; no row is ever deleted.
- The single answer "what is this seller entitled to" is `MEMBERSHIPS_FACADE`:
  `ownEntitlements(context)` for the seller's own session (`own-resources`, also before approval)
  and `sellerEntitlements(context, sellerId)` for the system actor. It is read on each call (no
  cache) and fails closed: any error is the default plan with no entitlement. A value that no longer
  parses, or `enabled: false`, is no entitlement. Callers never look at a plan code to decide.
- Admin routes `memberships/admin/...`: the plans, one seller's membership, the open overrides,
  and the changes. Keys: `memberships.plan.view` and `memberships.plan.manage`, both protected (senior admin
  only; the Viewer role does not get the view key). Every
  change but ending an override spends a fresh two-step code (step-up action
  `memberships.plan.change`), checks the version the admin saw and writes one audit row. Refused in
  an acting-as session.
- `catalog.photo-studio` (photo studio phase 2d; photo studio design section 15, owner decisions
  Q10 and Q11 of 9 Dec 2026): the seller's background removal. Value `cutoutMode`
  (`automatic` every new photo, `manual` only the photos the seller asks for, `off`),
  `cutoutsPerMonth` (0 to 100,000 photos a calendar month of the Market; a photo counts once) and
  `whenLimitReached` (today only `no-cutout`: the photo stays on the white frame). Unlike
  `assistant.seller`, a plan with no row gives its code default (`PHOTO_STUDIO_PLAN_DEFAULTS`:
  Starter manual 30, Pro automatic 300, Business automatic 1,500); the plans view marks it
  `isDefault`, and the first admin change writes the row (version 1, audited with the default as
  `before`). Own audit actions `memberships.plan-photo-studio.changed` and
  `memberships.photo-studio-override.granted` (the assistant's actions keep their exact shape).
  The facade answers `photoStudio` (override, else plan row, else plan default); it is null only
  when the store cannot be read (fail closed: no background removal). The Market's own cutout
  switch in catalog comes first; catalog counts the photos (`catalog.photo_studio_seller_cutouts`).
- memberships imports sellers only (store names and whether a seller exists). It publishes no
  events yet: nothing consumes a plan change in M1.

## Plan builder (ADR-0063, membership design v5.2, build PR 0.1)

- Tables: `programs`, `plans`, `plan_versions` (one draft per plan; a published version never
  changes) and `plan_offers`. The live version of a plan is its published version with the highest
  number. The content types are in `domain/version-content.ts`.
- `memberships.seed-seller-plans` (worker start, then hourly; `SeedSellerPlans`, rule `system`) moves
  a Market's three seller plans: program `seller-plans` (on), version 1 of each plan with exactly what
  the plan gives at that moment. Later runs write nothing, except a version for a value that an older
  release wrote into `plan_entitlements` after the live version. Audited as
  `memberships.seller-plans.seeded` and `memberships.plan-version.caught-up`. Nobody has to run it.
- The facade answers from the live version of the seller's plan (`application/live-plans.ts`); while a
  Market is not seeded, from `plan_entitlements` as in M1. `planRef` names the true plan; `plan` stays
  the code of the three old plans (`starter` for any other). A retired plan still answers for the
  sellers on it. `seller-plans-move.spec.ts` checks that the move changes no answer.
- A change on Settings › Membership plans writes `plan_entitlements` and publishes the plan's next
  version in one serializable unit. An open draft of the plan is not touched, so it may be based on
  an older version (`based_on_number`): the publish step must say so.
- Rules for the next builds: publish only after `lockPlan`; a new path that publishes a seller plan
  also writes `plan_entitlements` until the old table is dropped; publishing a draft, a program's
  status, retiring a plan and changing its rank need their own column grants and audit actions.

## Plans on the pages of the store (build PR 1.4)

- The facade gives storefront three reads (`application/page-programs-flow.ts`): `publicProgram`
  (anyone; the program is on, live versions only), `previewProgram` (drafts and programs that are off,
  only for an admin session that holds `memberships.plan.view` now; anyone else gets the public
  answer) and `programChoices` (admins; names only). None carries a member count. Off, retired,
  another Market or a fault: null.
- `domain/public-plans.ts` decides what is public. A plan is left out when it is by invitation only,
  when it has no name in the asked or the Market's language (ADR-0057), or when it has an audience,
  entry or stay condition: this module has no words for a condition until the library of PR 0.1 part
  two. Part two should answer the conditions in words there and drop that rule, **before the buyer
  club opens**: every plan of the club has a condition.
- A benefit is public only when it works: today the two entitlement keys. When the library has states,
  replace the key check with `state = available`. The daily AI spend cap of a seller is never
  answered.
- A plan without an offer is not the same as a free plan: PR 1.5 must not write "Free" from an empty
  `offers` alone. The program `seller-plans` is on since its seed, so `/sell/plans` is live as soon as
  the page is published and drawn.

## Deferred

- FE-20261207-membership-plan-members-super-list: the sellers on each plan as a super list.
- FE-20261207-membership-plans-editable-in-admin: plans created and renamed in the admin panel (being
  built: design v5.2, phase 0).
- FE-20261224-memberships-drop-m1-plan-tables: drop `plan_entitlements` and stop writing it.
- FE-20261207-membership-override-ending-reminder: a reminder before an override ends.
