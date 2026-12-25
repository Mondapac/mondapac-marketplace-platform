# Certificates before the start: screenshots (not part of CI)

Renders the Certificates page (`list`, `empty`, `many` with the search, `nothing` left to apply for,
`view-only`), the requirements page of a type (`needs`, and its states `needs-no-issuer`,
`needs-closed` for another business activity, `needs-exists`, `needs-view-only`, `needs-self`), the
Badges card of an offer (`badges`) and
the draft form with the issuer request open (`suggest`) and closed (`form`), the form with the
type's requirements (`apply`, and its states `apply-missing` after Review, `apply-changed`,
`apply-renew`, `apply-view-only`), the review page (`review-answers`, `review-changed`) and the status
page (`status-answers`), at 1280, 768 and 375 px
in light and dark. `VIEWS=needs,list` renders only those. Run from `apps/seller`:

    VITE_PATH=<vite package folder> NODE_PATH=<folder with playwright> CHROME_PATH=<chrome, optional> \
      node test/certificate-start-shots/run.mjs <out-dir>
