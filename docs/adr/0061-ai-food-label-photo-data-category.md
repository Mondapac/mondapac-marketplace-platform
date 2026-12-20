# ADR-0061: The `product-label` Data Category And The Food Label Reading

**Status:** Accepted — 2026-12-20. The project owner decided on 15 Nov 2026 (diet and allergen
plan, decision card T8) that a seller's label photo may prefill the Food facts form, each value
kept only once the seller confirms it, and said «ساخت» (build) on 18 Dec 2026 22:20Z for the build
brief that lists "label reading as capability `catalog.label-read` on the existing gateway file
input (ADR-0059)" with "a new data category, a rate counter and a daily spend cap". Drafted from
that brief; reviewed on the pull request that carries this text (Hassan, security-tester, is
mandatory: an AI surface, ADR-0019 R15). The owner approved the `product-label` data category
directly on 20 Dec 2026 10:25Z, on the merge card of PR 2006 ("ادغام PR 2006 (خواندن برچسب غذا با
هوش مصنوعی، خاموش) را تأیید میکنید؟", option "تأیید ادغام head 1431e1ca", whose text named "ردهٔ
دادهٔ جدید product-label (عکس برچسب غذا، ADR-0061)"); the head changed only to move the migration
after main's newest.
**Amends:** ADR-0019 decision 3 (adds one data category to the approved list); ADR-0059 decision 1
(the file input serves a second category).
**Relates to:** ADR-0019 R1, R2, R3, R4, R8, R9, R13, R14; ADR-0052; ADR-0053; ADR-0059;
`docs/modules/catalog/notes.md` ("Food label photo reading").

## Context
The Food facts card (DA1, DA3) asks a seller for the allergen statement, the "may contain" line,
the ingredients and the nutrition table: long work for each product, copied by hand from the pack.
Decision T8 lets the printed label prefill it. ADR-0059 opened file input for `vision`
capabilities but only for `seller-file` (the seller's own price list, stock list or invoice); a
food label is neither, so it needs its own category.

## Decision
1. **A new data category `product-label`**: a photo of the label printed on a food product's pack
   that a seller gives in the seller panel (ingredients, allergen statement, "may contain" line,
   nutrition table, serving size). Nothing else is in it. The capability's instructions tell the
   model to leave out names, addresses, phone numbers, email and web addresses, barcodes and prices.
2. **The photo is made again from its pixels** before it is sent: decoded with the upload bounds
   of the shared image pipeline (type by content, JPEG, PNG or WebP, at most 4 MiB, bounded
   decode, no animation) and written as one JPEG of at most 2048 px, so no metadata of the upload
   (EXIF, GPS, ICC, thumbnails) reaches the model. One photo, one page.
3. **One capability, `catalog.label-read`**: audience seller, task `vision`, seller-scoped, no tools,
   with its gateway switch `ai-capability-catalog-label-read`. It runs only while the Market's
   "Read from label photo" entry method is on (Allergen data entry page, DA1) and every gateway
   gate holds (emergency stop, capability switch, the seller's own AI switch, a route that serves
   `vision`, the recorded evaluation pass, the caps). Off, failing or out of budget, the seller
   enters by hand (R8).
4. **Copy, never guess** (R13, R14): the answer is a draft of what is printed: allergen codes of the
   Market's own list, the "may contain" codes, the ingredients as text and the numbers of the
   per-100 g or per-100 mL column. No diet, no "statement complete" (a seller commitment), no
   conversion from a per-serving column or from Calories. The answer is parsed strictly; a code
   outside the Market's list, a number outside the attribute's bounds or without a basis, and any
   key not asked for are dropped; text is stripped of control and direction characters (R9).
5. **The seller decides** (R2, R4): the panel marks each value "Read from label"; nothing is kept
   until the seller saves the form through the usual product save with every usual check (claim
   text, consistency rules, the Diet review queue). The photo, the answer and the draft are not
   stored or logged; the log has codes and counts only.
6. **Limits before the call**: 6 readings a minute per account and 40 a day per seller, then a
   Market ceiling of 1,000 a day (catalog rate counters), on top of the gateway's spend caps.

## Consequences
- The capability stays off until its real-model evaluation with label photos is recorded as passed
  (FE-20261220-label-read-evaluation-set) and an admin switches the entry method on.
- The admin platform product form has no label reading yet (FE-20261220-label-read-admin).
- The plan's platform-side comparison of saved values against the label (review reason
  `label-mismatch`) is not built: model output may not feed the review queue's intake on its own
  (R2), so it needs its own design (FE-20261220-label-read-mismatch).
