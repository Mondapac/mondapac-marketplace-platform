# Speed mode

**Status:** Accepted by the owner, 2026-10-09 (decision card in the project thread «علت کندی و برنامهٔ یک‌هفته‌ای»).

## Context
By 2026-10-09 about 25% of the platform was coded. Most model usage went to re-reading long
documents and long session contexts, three role reviews per PR, small PRs, design documents
written ahead of code, and bookkeeping. The identity track alone used about 46% of usage.
The single-open-migration rule, Figma round trips and owner approvals added waiting time.

## Decision
1. Coding runs on the cheaper model. The stronger model is used only for security review of
   sensitive paths.
2. One fresh session per work package, with a handoff of 5 KB max. No session lives longer than a day.
3. CI is the main gate. One combined QA + QC review per batch of PRs. The security review stays
   mandatory, but only for the paths listed in CLAUDE.md.
4. One complete feature per PR.
5. No new G1/G2 or design documents. Existing docs are read by section, not whole.
6. The board and status docs are updated once a day.
7. The single-open-migration-PR rule is lifted. An independent migration may merge out of number order; any
   other one is regenerated on top of main before merge ("Order of migrations" below).
8. Figma-first is paused for this period. UI is built from existing tokens and components.
9. At most four parallel build tracks, and one daily decision card for the owner.

## Order of migrations
Owner decision, 2026-12-26: independent migrations may merge out of number order. Reviewed by the database
designer. A running database applies the waiting migrations at each deployment, in number order within it; a new
database applies all of them in number order. Both must give the same result.

| Case | May the lower number merge later? | Why |
| --- | --- | --- |
| No common object changed, and neither reads or references what the other changes (full definition: CLAUDE.md) | Yes | Tried on two throwaway databases on 2026-12-26: 188505 and 188520 were held back until 189000 was in. `prisma migrate deploy` then applied them without a warning, both schemas were identical, and each `down.sql` ran |
| Both change a common object, or one reads what the other changes | No | The last one applied wins, so the two databases can differ |
| The lower number needs the higher one | No | A new database fails |

CI does not see the order a running database saw: `pnpm db:check-reversible` starts empty and sorts by number. So
the author checks the first case by hand before merging: list what the higher-numbered migrations on main change.
To roll back shared objects, run each `down.sql` in the reverse of the order they were applied
(`finished_at` in `_prisma_migrations`).

## Consequences
- Fewer review passes per change means more reliance on tests and CI. Security-sensitive paths
  keep a dedicated review, and the independent penetration test that real money waited for is passed, by the owner's word (ADR-0086).
- Figma falls behind the code and is back-ported later.
- The owner can lift speed mode at any time. The overridden rules then apply again.
