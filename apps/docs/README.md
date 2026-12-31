# Documentation site (`apps/docs`)

The documentation of the platform for sellers, buyers, the Mondapac team and developers. Built with
Astro Starlight. Nothing is published: it runs on your own computer.

```
pnpm --filter "@mondapac/docs..." build    # the API first, then the site
pnpm --filter @mondapac/docs start         # http://localhost:3005 (team edition)
pnpm --filter @mondapac/docs start public  # what sellers and buyers may see
pnpm --filter @mondapac/docs dev           # live reload while you write
pnpm --filter @mondapac/docs check:layout  # every page in Chrome, desktop to phone (build first)
pnpm docs:touched                          # pages your change makes out of date
```

On Windows: `scripts\docs-local.bat`.

- How to write a page: [write-a-page.md](src/content/docs/developers/working/write-a-page.md)
- How the pages stay true: [keep-the-docs-current.md](src/content/docs/developers/working/keep-the-docs-current.md)
- How the Persian pages are written: [translate-a-page.md](src/content/docs/developers/working/translate-a-page.md)
- How the pictures are made: [take-pictures.md](src/content/docs/developers/working/take-pictures.md)

| Folder | Holds |
| --- | --- |
| `src/content/docs/` | The pages. `reference/` folders are made from the code at every build and are not committed |
| `src/content/docs/fa/` | The Persian pages, with the same names as the English ones |
| `src/nav/` | The side menu, one file for each guide. The admin and buyer guides find their pages by folder |
| `src/assets/` | The pictures |
| `pending/` | Screens and modules whose page is not written yet |
| `pictures/` | The scripts that take the pictures from the running platform |
| `scripts/` | Build, checks and the pages made from the code |

When `pnpm test` says that a screen has no page, write one, or add the screen to `covers` of the
page that explains it. `pending/` is for the first writing of the guides only; it ends up empty.
