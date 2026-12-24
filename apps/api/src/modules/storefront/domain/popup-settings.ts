import { closedObject, problem, wholeNumber, type Problems } from './fields';

// The popup settings of a Market (popup upgrade PR 2.4, design v3 section 6.4): whether the buyer
// site shows popups at all, the rest after a buyer closes any popup, and whether popups wait while
// the cart has items. One set per Market, for every popup. Pure.

export const POPUP_REST_DAYS_MIN = 0;
export const POPUP_REST_DAYS_MAX = 30;

export interface PopupSettings {
  readonly enabled: boolean;
  /** Days without any popup after the buyer closes one; 0: only each popup's own rest. */
  readonly restDays: number;
  readonly holdWithCart: boolean;
}

/** What an admin edits with one save; the switch has its own two commands and keys. */
export type PopupRules = Pick<PopupSettings, 'restDays' | 'holdWithCart'>;

/** Before the first save: popups show, with 2 days of rest (john, 23 Dec 2026, Q1). */
export const DEFAULT_POPUP_SETTINGS: PopupSettings = Object.freeze({
  enabled: true,
  restDays: 2,
  holdWithCart: false,
});

/** Checks the edited rules; every problem is pushed with its path. Null when there is any. */
export function parsePopupRules(problems: Problems, input: unknown): PopupRules | null {
  if (!closedObject(problems, '', input, ['restDays', 'holdWithCart'])) return null;
  const restDays = wholeNumber(
    problems,
    'restDays',
    input['restDays'],
    POPUP_REST_DAYS_MIN,
    POPUP_REST_DAYS_MAX,
  );
  const holdWithCart = input['holdWithCart'];
  if (typeof holdWithCart !== 'boolean') {
    problem(problems, 'holdWithCart', holdWithCart === undefined ? 'required' : 'type');
    return null;
  }
  return restDays === null ? null : { restDays, holdWithCart };
}

export const samePopupSettings = (a: PopupSettings, b: PopupSettings): boolean =>
  a.enabled === b.enabled && a.restDays === b.restDays && a.holdWithCart === b.holdWithCart;
