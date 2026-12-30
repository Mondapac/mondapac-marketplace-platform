# Store credit page screenshots (not part of CI)

Renders the real `CreditRequestsList` (super list 24) against a stub API with fixture requests at
1280, 768 and 360 px in light and dark, plus the filter panel, the row Actions menu and the
Details, Approve (empty and typed) and Reject dialogs, and Give credit (empty, a customer
chosen, given, sent for approval), Take back credit (within and above the limit, a wrong amount,
sent for approval), the figures that could not be read, the queue of the second admin
(`queue`), and the promotion credits of a customer's page (`customer`, `customer-take-back`). `SHOTS`, `WIDTHS` and `SCHEMES` take a part of them. Run from `apps/admin`:

    VITE_PATH=<vite package folder> node test/credit-requests-shots/run.mjs <out-dir>
