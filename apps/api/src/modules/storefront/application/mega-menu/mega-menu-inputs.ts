/** The menu a request names; its id is checked by the use case. */
export interface MegaMenuRef {
  readonly id: unknown;
}

/** A change of one menu: its id and the unchecked body. */
export interface MegaMenuChange extends MegaMenuRef {
  readonly body: unknown;
}
