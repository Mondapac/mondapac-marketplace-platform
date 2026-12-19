# config/storefront-footer-defaults

The default footer of a Market's buyer site (CMS › Footer), one `<CODE>.json` per Market:
`{ "market": "<CODE>", "note": "...", "document": { ... } }`, where `document` is a footer document
exactly as the admin page saves it (docs/modules/storefront/footer.md). The API checks every file
with the same rules as an admin's save at start-up and refuses to start on a bad file.

A Market starts from its file until an admin saves a footer, and "Reset to default" brings it back.
A Market with no file starts from the Market-neutral built-in footer in
`apps/api/src/modules/storefront/domain/footer.ts`. Tax wording, cities and payment providers belong
in the Market's file, never in the built-in footer.

AU holds the texts of footer management design v3, section 5 (john, 18-19 Dec 2026).
