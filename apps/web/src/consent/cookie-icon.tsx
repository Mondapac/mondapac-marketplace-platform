/**
 * The cookie beside the text of the cookie bar (owner's choice, 31 Dec 2026). Decorative: the words
 * beside it say everything. Its colours stay the same in every palette, as a cookie's do.
 */
export function CookieIcon() {
  return (
    <svg className="consent-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        className="consent-icon-dough"
        d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <g className="consent-icon-chips">
        <circle cx="8.3" cy="8.4" r="1.35" />
        <circle cx="15.8" cy="15.6" r="1.4" />
        <circle cx="12.2" cy="12" r="1.15" />
        <circle cx="11" cy="17.6" r="1.2" />
        <circle cx="6.6" cy="13.8" r="1.2" />
      </g>
      <g className="consent-icon-crumbs">
        <circle cx="11" cy="7" r="0.5" />
        <circle cx="9.4" cy="11" r="0.45" />
        <circle cx="14.6" cy="18.6" r="0.5" />
      </g>
    </svg>
  );
}
