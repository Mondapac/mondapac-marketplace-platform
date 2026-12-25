# Certificate type activation screenshots (not part of CI)

Renders the rule "New certificate types need a second admin" on Approval rules, the proposed type
page for one admin, and the activation dialog with the two-step code dialog, with fixtures and
mocked answers, at 1280 and 375 px in light and dark. Run from `apps/admin`:

    VITE_PATH=<vite package folder> NODE_PATH=<folder with playwright> CHROME_PATH=<chrome, optional> \
      node test/type-activation-shots/run.mjs <out-dir>
