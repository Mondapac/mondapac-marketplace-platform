import type { LastChangedValue } from '@mondapac/ui';

// Answers of the buyer assistant settings routes (apps/api admin-assistant-settings.controller.ts).

export const ASSISTANT_VIEW_PERMISSION = 'assistant.settings.view';
export const ASSISTANT_MANAGE_PERMISSION = 'assistant.settings.manage';
export const ASSISTANT_SETTINGS_PATH = 'assistant/admin/settings';

export const AUDIENCES = ['internal', 'percent', 'all'] as const;
export const SCOPES = ['read-only', 'cart-suggestions'] as const;
export const USER_GROUPS = ['guests-and-customers', 'customers-only'] as const;
export const RETENTIONS = ['none', '30-days', '12-months'] as const;
export const REPLY_LANGUAGES = ['buyer', 'english'] as const;
export const SUPPORT_HANDOFFS = ['email-link', 'in-panel-form'] as const;

export type Audience = (typeof AUDIENCES)[number];
export type Scope = (typeof SCOPES)[number];
export type UserGroup = (typeof USER_GROUPS)[number];
export type Retention = (typeof RETENTIONS)[number];
export type ReplyLanguage = (typeof REPLY_LANGUAGES)[number];
export type SupportHandoff = (typeof SUPPORT_HANDOFFS)[number];

/** Every field the PUT takes; the API replaces all of them at once. */
export interface AssistantSettings {
  readonly enabled: boolean;
  readonly audience: Audience;
  /** 1 to 100 when `audience` is `percent`, else null. */
  readonly audiencePercent: number | null;
  readonly scope: Scope;
  readonly users: UserGroup;
  readonly guestMessageLimit: number;
  readonly customerMessageLimit: number;
  readonly retention: Retention;
  readonly replyLanguage: ReplyLanguage;
  readonly supportHandoff: SupportHandoff;
  /** "Basket proposals from a list" (stage 1). Default off. */
  readonly basketProposals: boolean;
  /** "Diet and allergy basket" (stage 5). Default off; works only with `basketProposals`. */
  readonly dietBasket: boolean;
  /** "Economic basket" (stage 2). Default off; works only with `basketProposals`. */
  readonly economicBasket: boolean;
  /** "Read photo of a list" (stage 3). Default off; needs basketProposals. */
  readonly listPhotos: boolean;
  /** Photos of a list per hour, 0 to 20 (defaults 2 and 5). */
  readonly guestPhotoLimit: number;
  readonly customerPhotoLimit: number;
  /** Buyer services (stage 4), each off by default. */
  readonly deliveryAreaCheck: boolean;
  readonly reviewSummaries: boolean;
  readonly offersList: boolean;
  readonly orderStatus: boolean;
  /** null: the storefront shows its own default text. */
  readonly welcomeText: string | null;
}

export interface AssistantSettingsAnswer {
  /** The newest change, from the audit log; null while it was never changed. */
  readonly lastChanged?: LastChangedValue | null;
  /** 0 while the built-in defaults are in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly settings: AssistantSettings;
  /** The key itself never leaves the server. */
  readonly apiKey: 'set' | 'not-set';
  /** Read-only figures: spend in micro US dollars (1e-6 USD), the Market's own days. */
  readonly spend: {
    readonly todayMicroUsd: number;
    readonly monthMicroUsd: number;
    readonly conversationsToday: number;
    readonly lastAutoOff: { readonly at: string; readonly cap: 'daily' | 'monthly' } | null;
  };
  /** Options shown but not selectable yet. */
  readonly unavailableOptions: {
    readonly scope: readonly Scope[];
    readonly supportHandoff: readonly SupportHandoff[];
  };
}
