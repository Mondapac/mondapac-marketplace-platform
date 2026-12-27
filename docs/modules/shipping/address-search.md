# The address search (Mapbox Geocoding)

Moved from the buyer site's and the seller panel's servers into this module by Connections PR 5b (2026-12-27), so that its token is
kept in one place (Settings > Connections > Mapbox address search, ADR-0080).

| Route | Who | What |
| --- | --- | --- |
| `GET shipping/map-key` (`searchCountry`) | anyone | Whether there is a search for the buyer site, and in which country |
| `POST shipping/address-search/places` | anyone | Street addresses and suburbs for a typed text, ranked towards `near` |
| `POST shipping/address-search/suburb` | anyone | The suburb at a pin; never the street found there |
| `POST shipping/address-search/address` | signed-in buyer | The street address at a pin, to check before a save |
| `POST shipping/address-search/keep` | signed-in buyer | A picked address in the form that may be saved |
| `GET shipping/seller-address-search` | signed-in seller, approved or not | Whether there is a search |
| `POST shipping/seller-address-search/streets`, `/keep` | the same | Street addresses; the picked one in the form that may be saved |

- **An address never lands in a log.** Every ask is a POST; a log line names the ask, the status and nothing else. The URL to Mapbox
  holds the token and the address, so neither it nor an error's own text is logged.
- **Mapbox gets** the typed text, a point and the country. Never the person's network address, name, account or browser.
- **The token** is read from Connections on every search and never kept. No route answers it. Removed, leaked or unreadable: there is no
  search, and people type the address.
- **The country** is `customers.address.countryCode` of the Market. A Market without an address book has no search.
- **Limits** (`process-address-search-limits.ts`), in this process's memory, so several instances each allow them. The usage alert in
  the Mapbox account is the guard over all. A pin counts as a search; the postcode of a suburb counts as one more. What one
  account's or client's own limit refuses is not counted for everybody. One log line a window when everybody's is spent
  (`shipping.address-search.process-limit`).

  | | Each | Whole process |
  | --- | --- | --- |
  | Buyers, search and pin (by client address; signed-in routes by account) | 60 a minute | 1,200 a minute |
  | Buyers, keep | 5 a minute | 100 a minute |
  | Sellers, search | 60 a minute, 500 a day | 600 a minute, 20,000 a day |
  | Sellers, keep | 5 a minute, 40 a day | 60 a minute, 2,000 a day |

- **What may be stored:** Mapbox's terms let only the answer of `keep` be stored (`permanent=true`, the dearer request).
- **The server's own token** is `MAPBOX_SEARCH_TOKEN` of the API. It counts only until one was saved in the panel. On a developer's
  computer (`NODE_ENV=development`) an API without that variable takes the one in `apps/web/.env.local` or `.env`.
- **One token for the site and the setup.** Where only `SELLER_MAPBOX_SEARCH_TOKEN` was set, the buyer site now searches too.
- **Release:** the API first, then the site and the seller panel. The other way round there is no search until the API follows.
