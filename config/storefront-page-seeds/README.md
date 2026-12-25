# config/storefront-page-seeds

The starting text of a Market's storefront system pages, one `<CODE>.json` per Market (footer pages
phase 1). `pages` maps a system page key (`terms`, `privacy`, `cookies`, `seller-terms`, ...) to its slots, each
a list of `{ module, config }` exactly as the admin editor stores them. The API checks every page
against its template and every module against its settings check at start-up, and refuses to start
on a bad file.

The text is only the first draft an admin opens: buyers see a page only once a version is
published. Write each gap a person must fill as `{{Name of the gap}}`; a page cannot be published
while a switched-on module still holds one. A Market with no file starts every page empty.

AU also holds the help pages (`help`, `help-delivery`, `help-returns`, `help-contact`) and the
company and seller pages (`about`, `help-certificates`, `seller-guidelines`), which have no gap and
one admin publishes. The plan pages (`club`, `sell-plans`) start without a program: the admin picks one
in each plan module and fills the answers. Never write a price, a rate or a benefit there; they come
from the plan builder.

See docs/modules/storefront/storefront.md, "Starting texts of the legal pages".
