/** The menu a request names (`left` or `browse`), checked by the use case. */
export interface SiteMenuRef {
  readonly menu: unknown;
}

/** A change of one menu: which one, and the unchecked body. */
export interface SiteMenuChange extends SiteMenuRef {
  readonly body: unknown;
}
