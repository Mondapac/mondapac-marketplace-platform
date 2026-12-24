// The popup settings of the Market as the admin panel reads and writes them (apps/api storefront
// module: admin-popup-settings.controller.ts). The switch has its own two commands, because
// turning popups off and on need different keys.

export const POPUP_SETTINGS_PATH = '/content/popups/settings';
export const POPUP_SETTINGS_API_PATH = 'storefront/admin/popup-settings';
export const POPUPS_ON_API_PATH = `${POPUP_SETTINGS_API_PATH}/turn-on`;
export const POPUPS_OFF_API_PATH = `${POPUP_SETTINGS_API_PATH}/turn-off`;

export const REST_DAYS_MAX = 30;

export interface PopupSettings {
  /** 0 before the first change; the next save sends it back. */
  readonly version: number;
  readonly changedAt: string | null;
  readonly enabled: boolean;
  /** Days without any popup after a buyer closes one. */
  readonly restDays: number;
  readonly holdWithCart: boolean;
}

/** The whole days a typed rest means, 0 to 30; null when it is anything else. */
export function restDaysOf(typed: string): number | null {
  const text = typed.trim();
  if (!/^\d{1,2}$/u.test(text)) return null;
  const days = Number(text);
  return days <= REST_DAYS_MAX ? days : null;
}
