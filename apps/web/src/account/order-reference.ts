// The references the API gives orders (`MP-7K3D-9QXA`) and their seller parts (`MP-7K3D-9QXA-2`):
// unique in the Market, set when the order is placed, never changed. The site only shows them; it
// never makes one from an id. Crockford's alphabet: no I, L, O or U.

const ORDER_REFERENCE = /^MP-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/u;
const PART_REFERENCE = /^MP-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[1-9][0-9]{0,2}$/u;

/** Whether text is an order reference as the API writes it. */
export const isOrderReference = (value: unknown): value is string =>
  typeof value === 'string' && ORDER_REFERENCE.test(value);

/** Whether text is a seller part's reference as the API writes it. */
export const isPartReference = (value: unknown): value is string =>
  typeof value === 'string' && PART_REFERENCE.test(value);
