// CSS cannot tell "<li><i></i> Filter" from "<li>Select <i></i> Filter": `:first-child` skips plain
// text. An icon that truly opens a list item or a cell gets the class `lead` here, so only that one
// takes the place of the bullet (src/styles/docs.css).

/** The HTML of a page with `lead` on every icon that opens a list item or a table cell. */
export const markLeadIcons = (html) =>
  html.replace(/(<(?:li|td)(?:\s[^<>]*)?>\s*<i class="i-[a-z-]+)(?=")/g, '$1 lead');
