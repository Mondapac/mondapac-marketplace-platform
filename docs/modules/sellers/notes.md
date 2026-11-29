# sellers: implementation notes

## Store names in the admin panels (BUG-043 follow-up, 2026-11-29)

`sellerSummaries` gives only the approved public store name (rule `anonymous`), so an admin list
showed «Unnamed seller» for every seller not approved yet. The facade method `adminSellerNames`
(rule `permissions [sellers.seller.view]`, the key of the admin Sellers list) answers the approved
public name and, for a seller without an approved revision, the store name of its file (the draft),
flagged `approved: false`. Never the legal name or an address. One statement per batch of at most
100 ids on `sellers.seller_files`.

Other modules read it through `readAdminStoreNames` (exported by `sellers`): for an authenticated
admin it asks `adminSellerNames`; an admin without the key (`access.denied`) and every other caller
(customer, seller, system) get `sellerSummaries` as before, so the buyer site and the seller panel
never see a draft name. Adapters on it: payments (`SellerNames`), commission-payouts (payouts,
disputes), catalog (`SellerNamesReader`: products, review queue, variant requests, category
proposals, missing-details email), certification (certificate and issuer queues) and dashboard
(admin KPI top sellers). Ordering and pricing keep the public name (an unapproved seller has no
orders or Offers). The store-name search stays on approved names (FE register item
`FE-20261129-admin-search-unapproved-seller-name`).
