import type { KeyWrapper } from '../subject-keys/key-wrapper';

/** What the data key of one entered set is bound to. The wrapping key itself is the stack's own. */
export interface ConnectionKeyBinding {
  /** The Market that holds the row, or `site` for a service every Market shares. */
  readonly holder: string;
  readonly service: string;
  readonly valueId: string;
}

export type ConnectionKeyWrapper = KeyWrapper<ConnectionKeyBinding>;
