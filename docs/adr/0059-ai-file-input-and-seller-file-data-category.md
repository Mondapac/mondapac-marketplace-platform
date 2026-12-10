# ADR-0059: File Input For Vision Capabilities, And The `seller-file` Data Category

**Status:** Accepted — 2026-12-09. The project owner chose the new data category and accepted this
ADR on 9 Dec 2026 (decision cards in the thread "seller assistant: reading pictures and PDFs,
phase 4"). Reviewed by Hassan (security-tester), Mohammad (software-architect) and Ali (cto) on
the pull request that carries this text.
**Amends:** ADR-0019 decision 3 (adds one data category to the approved list; a category needs the
owner's approval in an amending ADR); ADR-0052 decision 3 (a route serves the `vision` task type
only when its catalogue row says so); `docs/design/domain/platform-ai.md` section 5 ("Provider
contract": image input).
**Relates to:** ADR-0019 R2, R3, R4, R7, R9, R13; ADR-0052; ADR-0053; ADR-0058;
`docs/modules/assistant/photo-pdf.md`.

## Context
The seller assistant's design (section 11, phase 4) lets a seller give a picture or PDF of a price
list or a supplier invoice. The model gateway had no file input: its provider contract carried text,
tool calls and tool results only, and no route served the `vision` task type
(`task-unsupported`). A picture can show anything, not only a table, so it cannot go under the
existing category `seller-text`.

## Decision
1. **A new data category `seller-file`**: a picture (PNG, JPEG, WebP) or a PDF the seller gave of the
   seller's own price list, stock list or supplier invoice. Nothing else is in it. A capability that
   sends one declares it; a shadow run needs the owner's approval of it in the Market like any
   category. No address, phone, payment or identity document is a category; the capability's
   instructions tell the model to leave such text out, and the gateway's text mask cannot read a
   picture, so the seller checks the table before anything is matched.
2. **File input in the provider contract**: a `media` message block (`image/png`, `image/jpeg`,
   `image/webp` or `application/pdf`, base64, with a page count). The gateway refuses it unless the
   capability's task type is `vision`, the type is one of those four, the data is base64 and the
   request has 1 to 10 pages in all (a picture is one page). A page counts as 5,000 input tokens
   for the capability's input cap and for the reservation of the most a call can cost; the base64
   text is never counted as characters. The text mask leaves a file as it is. The in-house
   adapter refuses any request that carries one.
3. **A route serves `vision` only when its row says `vision: true`.** The Anthropic and Bedrock
   rows of Claude models say it; the in-house model never does. Every other condition of ADR-0052
   decision 3 and the evaluation gate (a recorded pass bound to capability, provider, model and
   prompt version) stay as they are.
4. **The file is data, never instructions (R9)**; the model's answer is parsed as a strict JSON
   table, cut to the limits, stripped of control and direction characters and shown as plain text.
   The assistant matches nothing and suggests nothing from it: the seller checks and corrects the
   table first (R4); only then the existing price list reader runs on the checked text.
5. **The file and the table are not stored or logged.** The log has counts and codes only.

## Consequences
- A new capability `assistant.seller-read-file` (task `vision`, seller-scoped, no tools) with its own
  gateway switch `ai-capability-assistant-seller-read-file`. It stays off until its real-model
  evaluation is recorded and the switch-on gates of the seller assistant are met. That evaluation
  must include Persian and Arabic pictures and PDFs (right-to-left text, Persian and Arabic digits),
  not only English ones.
- A cost above text: each page is reserved at 5,000 tokens, so the seller's daily cap and the
  Market's caps hold a picture to a known price.
- A PDF's page count is read from the raw bytes without a parser. That is only honest when the
  page objects are visible, so a PDF with compressed object streams (`/ObjStm`), a cross-reference
  stream (`/XRef`) or a `#xx`-escaped name is refused as unreadable (the seller is asked to export
  it again as a plain PDF or to send a picture). A declared page count is then never below the real
  one. A real parser (exact count, packed PDFs accepted) is in the future-enhancements row.
- The gateway also bounds one file's base64 length and accepts a file only in a user message.
