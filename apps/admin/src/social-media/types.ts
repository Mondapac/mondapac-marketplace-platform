// Answers and keys of the Market's Social media routes (apps/api settings module; footer pages,
// phase 4). The panel follows what the API answers and checks first only so that a typo never
// leaves the page; the API checks every value again.

export const SOCIAL_MEDIA_VIEW_PERMISSION = 'settings.social-media.view';
export const SOCIAL_MEDIA_MANAGE_PERMISSION = 'settings.social-media.manage';

export const SOCIAL_MEDIA_PATH = 'settings/admin/social-media';

/** The networks in the order the footer shows them. */
export const NETWORKS = [
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'pinterest',
  'whatsapp',
  'telegram',
] as const;
export type Network = (typeof NETWORKS)[number];

/** The hosts each network's link may use (the host itself or a sub-domain), as the API checks. */
export const HOSTS: Readonly<Record<Network, readonly string[]>> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  x: ['x.com', 'twitter.com'],
  linkedin: ['linkedin.com'],
  pinterest: ['pinterest.com', 'pinterest.com.au'],
  whatsapp: ['wa.me', 'whatsapp.com'],
  telegram: ['t.me', 'telegram.me'],
};

export const ABN_CODE = 'company-abn';
/** What the API stores for no link and no ABN. */
export const NONE = 'none';
export const URL_MAX = 300;

export const enabledCode = (network: Network) => `social-${network}-enabled` as const;
export const urlCode = (network: Network) => `social-${network}-url` as const;

export const CODES: readonly string[] = [
  ...NETWORKS.flatMap((network) => [enabledCode(network), urlCode(network)]),
  ABN_CODE,
];

const DEFAULTS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(NETWORKS.map((network) => [enabledCode(network), 'off'] as const)),
  ...Object.fromEntries(NETWORKS.map((network) => [urlCode(network), NONE] as const)),
  [ABN_CODE]: NONE,
};

export interface SocialMediaSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the default is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
}

export interface SocialMediaAnswer {
  readonly settings: readonly SocialMediaSetting[];
}

/** One row of an answer, or its launch default when the API did not name it. */
export function settingOf(answer: SocialMediaAnswer, code: string): SocialMediaSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: DEFAULTS[code] ?? NONE,
      version: 0,
      updatedAt: null,
    }
  );
}

/** What the page shows in a text box for a stored value (none is an empty box). */
export const shownOf = (stored: string): string => (stored === NONE ? '' : stored);

/**
 * A link typed in the page as the API stores it: empty is `none`; otherwise `https` on the
 * network's own host, no white space, at most 300 characters. Null when it is not allowed.
 */
export function urlValueOf(network: Network, typed: string): string | null {
  const text = typed.trim();
  if (text === '') return NONE;
  if (text.length > URL_MAX) return null;
  const hosts = HOSTS[network].map((host) => host.replaceAll('.', '\\.')).join('|');
  const pattern = new RegExp(`^https://(?:[a-z0-9-]+\\.)*(?:${hosts})(?:[/?#][^\\s<>"'\\\\]*)?$`);
  return pattern.test(text) ? text : null;
}

const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];

/** An ABN typed with or without spaces as eleven digits with valid check digits; else null. */
export function abnValueOf(typed: string): string | null {
  const text = typed.replace(/\s+/g, '');
  if (text === '') return NONE;
  if (!/^[0-9]{11}$/.test(text)) return null;
  const digits = [...text].map(Number);
  digits[0] = digits[0]! - 1;
  const sum = digits.reduce((total, digit, index) => total + digit * ABN_WEIGHTS[index]!, 0);
  return sum % 89 === 0 ? text : null;
}

/** Eleven digits as the usual `12 345 678 901`; anything else as it is. */
export function abnShown(stored: string): string {
  const text = shownOf(stored);
  return /^[0-9]{11}$/.test(text)
    ? `${text.slice(0, 2)} ${text.slice(2, 5)} ${text.slice(5, 8)} ${text.slice(8)}`
    : text;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The row's `review` flag when it is well formed; nothing otherwise (no note is then asked). */
function reviewOf(value: unknown): Pick<SocialMediaSetting, 'review'> | Record<string, never> {
  if (!isRecord(value) || typeof value['reviewed'] !== 'boolean') return {};
  return {
    review: {
      reviewed: value['reviewed'],
      risk: typeof value['risk'] === 'string' ? value['risk'] : '',
    },
  };
}

/** The settings answer checked: rows with a code, a text value and a whole version; else null. */
export function socialMediaAnswerOf(value: unknown): SocialMediaAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: SocialMediaSetting[] = [];
  for (const row of value['settings'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      typeof row['value'] !== 'string' ||
      !Number.isInteger(row['version'])
    ) {
      return null;
    }
    rows.push({
      code: row['code'],
      value: row['value'],
      version: row['version'] as number,
      updatedAt: typeof row['updatedAt'] === 'string' ? row['updatedAt'] : null,
      ...reviewOf(row['review']),
    });
  }
  return { settings: rows };
}
