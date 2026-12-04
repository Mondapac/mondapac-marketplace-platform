# Readable ids, screenshots (not part of CI)

Renders the pages changed by the readable-ids PRs with fixtures: the order Payment card (custom tax
strategy with a copy button), the offer review list (Seller column), the certificate review and
issuer request headers (Open seller), the dispute page (order link) and the certificate policy form
(a category that left the tree). 1280 and 375 px, light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> PW_PATH=<folder holding playwright> \
      node test/readable-ids-shots/run.mjs <out-dir>

`ONLY=<page>` takes one page (`order`, `offers`, `review`, `request`, `dispute`, `policy`).
