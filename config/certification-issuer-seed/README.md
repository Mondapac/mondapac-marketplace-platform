# Starting list of certificate issuers

One file per Market (`<MARKET>.json`), read by the `certification` module when the worker starts
(`infrastructure/seed/file-issuer-seed.ts`). It is seed input, not Market configuration. The job
`certification.seed-certification-types` writes the issuers that are missing, after the types.

- **Never active.** Every row is written as `proposed`. The file has no state field. An admin
  activates an issuer with an expert's approval reference. The official lists cover **export**
  only, and a place on one does not approve a body for this marketplace.
- **Create only.** An issuer that exists is never changed, whatever its name or state now is.
  Removing a row here does not remove an issuer from a database.
- **`key` is permanent.** The issuer's id is computed from Market, type and `key`, which is how the
  job recognises an issuer an admin has renamed. To follow a change of name, edit `displayName`
  (this affects new databases only) and keep `key`.
- **A type the Market does not have, or that is not live, is skipped** and picked up by the first
  run after it goes live.
- `source` says who published the list, for what (`purpose`, today only `export`), the page's own
  "current as of" date (or its "last updated" date when it has no other) and the day a person read it. Update both dates when you check the page
  again. `locality` helps a person tell similar names apart; it is not stored in the database.

A Market without a file starts with no issuers.
