// Marketing consent (personalization package 1b; owner decision 3 of 2026-10-18): express opt-in.
// A customer receives marketing on a channel only after they ticked an unticked box (sign-up) or
// switched it on (account page); withdrawing is always possible and takes effect at once. The
// channels are apart: agreeing to email says nothing about notifications on a phone (`push`).

/** The channels a marketing consent covers. */
export const MARKETING_CHANNELS = ['email', 'push'] as const;
export type MarketingChannel = (typeof MARKETING_CHANNELS)[number];

/**
 * Where a change came from, kept with every change as the proof of consent: the sign-up checkbox,
 * the account page, or the one-click unsubscribe link of a marketing mail.
 */
export const CONSENT_SOURCES = ['sign-up', 'account', 'unsubscribe-link'] as const;
export type ConsentSource = (typeof CONSENT_SOURCES)[number];

/** The sources a signed-in customer may name when they change their own consent. */
export const CUSTOMER_CONSENT_SOURCES: readonly ConsentSource[] = ['sign-up', 'account'];

/**
 * The kinds of marketing email a customer chooses between (marketing plan PR 5.1): offers and
 * coupons, news, the reminder of a left cart and the invitation to review. Every marketing mail is
 * of exactly one kind, and goes only to a customer who agreed to that kind.
 */
export const EMAIL_KINDS = ['offers', 'news', 'cart-reminders', 'review-requests'] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

export const isEmailKind = (value: unknown): value is EmailKind =>
  typeof value === 'string' && (EMAIL_KINDS as readonly string[]).includes(value);

/**
 * The version of the words a customer agreed to, kept with every change as part of the proof. The
 * words are the buyer site's (apps/web/messages/en.json; `apps/web/test/consent-wording.spec.ts`
 * pins them): a change of their meaning gets a new version here.
 * `sign-up-1`: the box of the Welcome step; `settings-1`: the one switch in Settings; `kinds-1`:
 * a switch per kind in Settings; `phone-1`: the switch for notifications on a device.
 */
export const CONSENT_WORDINGS = ['sign-up-1', 'settings-1', 'kinds-1', 'phone-1'] as const;
export type ConsentWording = (typeof CONSENT_WORDINGS)[number];

/** The words a screen that offers a choice per kind may name. */
export const KIND_WORDINGS: readonly ConsentWording[] = ['kinds-1'];

/**
 * The words of the switch for notifications on a phone or computer (marketing plan PR 5.5), and the
 * kinds those words name. The one consent of the `push` channel.
 */
export const PUSH_CHOICE: {
  readonly wording: ConsentWording;
  readonly kinds: readonly EmailKind[];
} = { wording: 'phone-1', kinds: ['offers', 'news'] };

/** The words of the screens with one choice, and the kinds those words name (nothing else). */
export const SINGLE_CHOICE: Readonly<
  Record<
    'sign-up' | 'account',
    { readonly wording: ConsentWording; readonly kinds: readonly EmailKind[] }
  >
> = {
  'sign-up': { wording: 'sign-up-1', kinds: ['offers', 'news'] },
  account: { wording: 'settings-1', kinds: EMAIL_KINDS },
};

/**
 * The kinds a consent covers. None without consent. A consent recorded before the kinds existed
 * (`kinds` null) covers the kinds its screen named, never more.
 */
export function kindsOf(
  consent: {
    readonly granted: boolean;
    readonly source: ConsentSource;
    readonly kinds: readonly EmailKind[] | null;
  } | null,
): readonly EmailKind[] {
  if (consent === null || !consent.granted) return [];
  if (consent.kinds !== null) return consent.kinds;
  return consent.source === 'unsubscribe-link' ? [] : SINGLE_CHOICE[consent.source].kinds;
}

export const isCustomerConsentSource = (value: unknown): value is 'sign-up' | 'account' =>
  typeof value === 'string' && (CUSTOMER_CONSENT_SOURCES as readonly string[]).includes(value);
