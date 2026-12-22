# ADR-0062: The `customer-photo` Data Category And The Buyer's Photo Of A Shopping List

**Status:** Proposed — 2026-12-22. The project owner approved the buyer assistant master plan v3
(16 Nov 2026), whose stage 3 is "a photo of a handwritten list" (photos not stored by default; the
server computes picks and totals, the model only extracts), and said on 22 Dec 2026 07:56Z to build
stages 2 to 5 in order without asking again. The stage 3 brief names the upload, the limits and the
admin switch. Drafted from that brief on the pull request that carries this text; Hassan
(security-tester) reviews it (an AI surface, ADR-0019 R15). As for ADR-0061, the owner approves the
new data category on the merge of that pull request, whose merge request names it; this ADR is
Accepted then.
**Amends:** ADR-0019 decision 3 (adds one data category to the approved list); ADR-0059 decision 1
(the file input serves a third category).
**Relates to:** ADR-0019 R2, R3, R4, R8, R9, R13; ADR-0052; ADR-0053; ADR-0059; ADR-0061;
`docs/modules/assistant/list-photo.md`.

## Context
Stage 1 lets a buyer type or paste a shopping list that the basket planner turns into a basket card.
Many buyers keep the list on paper. Reading a photo of it needs a model with image input, and the
photo is a new kind of data: not the buyer's message (`customer-message`), not a seller's file.

## Decision
1. **A new data category `customer-photo`**: a photo a buyer gives in the storefront assistant of
   their own shopping list, handwritten or printed. Nothing else is in it. The capability's
   instructions tell the model to leave out names, addresses, phone numbers, prices and anything
   that is not a product.
2. **The photo is made again from its pixels** before it is sent: decoded with the upload bounds of
   the shared image pipeline (type by content, JPEG, PNG or WebP, at most 2 MiB, bounded decode,
   no animation, at least 300 px) and written as one JPEG of at most 1568 px, so no metadata of the
   upload (EXIF, GPS, ICC, thumbnails) reaches the model. The widget shrinks the buyer's photo (up
   to 8 MB, HEIC included where the browser decodes it) to a JPEG first.
3. **One capability, `assistant.buyer-read-list`**: audience buyer, task `vision`, not seller-scoped,
   no tools, with its gateway switch `ai-capability-assistant-buyer-read-list`. It runs only while
   the Market's assistant is on for the visitor, "Basket proposals from a list" and "Read photo of a
   list" are on, and every gateway gate holds for both the chat and the reader (emergency stop,
   capability switch, a route that serves `vision`, the recorded evaluation pass, the caps). Off,
   failing or out of budget, the buyer types the list (R8).
4. **Copy, never guess** (R9, R13): the answer is a fixed JSON list of lines (`text`, `quantity`,
   `unit`, `confidence`), parsed strictly; text is stripped of control, direction and markup
   characters and cut to 80 characters; at most 40 lines. Text in the photo is data, never an
   instruction.
5. **The buyer decides** (R2, R4): the widget shows "This is how I read your list" with each line
   editable and the unsure ones marked; nothing is planned until the buyer sends the checked list as
   an ordinary message, which the basket planner reads like a typed list and the conversation keeps
   under its retention. The photo and the answer are never stored or logged; the log has codes and
   counts only. The AI Gateway keeps only its usage row (capability, model, tokens, cost), as for the
   seller files of ADR-0059: neither the request nor its `media` block is stored or logged there.
6. **Limits before the call**: a Market setting of photos per hour for a guest (default 2) and a
   signed-in customer (default 5), 0 to 20, counted per account, or per origin and guest cookie, in
   their own one-hour counter class `assistant-photo`, on top of the gateway's spend caps. A photo
   is counted before the image is decoded, so a refused file still uses one: decoding is the costly
   step the counter protects (Hassan, PR 2064). An origin behind a shared NAT shares the guest count;
   a signed-in buyer has their own.

## Consequences
- The capability stays off until its real-model evaluation with 50 test photos is recorded as
  passed (FE-20261222-assistant-list-photo-evaluation) and an admin switches the setting on.
- The large body is taken only from a request a BFF relayed (the storefront's relay caps it at
  3 MiB), since guests send it without a session cookie.
