import type { AccessDenied } from '../../../platform/authz';
import type { FieldIssue } from '../domain/campaign';
import type { EmailBlocker } from '../domain/campaign-email';

/** Every refusal of a marketing use case; the HTTP status of each is in presentation. */
export type MarketingFailure =
  | AccessDenied
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  /** The Market configures no marketing. */
  | { readonly code: 'marketing.unavailable' }
  | { readonly code: 'marketing.not-found' }
  /** Someone else changed the campaign since the caller read it. */
  | { readonly code: 'marketing.changed' }
  /** The campaign's state does not allow this change. */
  | { readonly code: 'marketing.invalid-state' }
  /** A named promotion already belongs to another campaign. */
  | { readonly code: 'marketing.promotion-taken' }
  /** The address of the link is taken, or the code already belongs to a partner. */
  | { readonly code: 'marketing.link-taken' }
  | { readonly code: 'marketing.partner-taken' }
  /** It was opened, or an order came from it, so it cannot be removed. */
  | { readonly code: 'marketing.in-use' }
  /** Promotions are off, or cannot be read now. */
  | { readonly code: 'marketing.promotions-off' }
  | { readonly code: 'marketing.promotions-unavailable' }
  /** Pages, popups, slides or showcases cannot be read now. */
  | { readonly code: 'marketing.content-unavailable' }
  /** What still keeps an email from being scheduled or approved. */
  | { readonly code: 'marketing.email-not-ready'; readonly reasons: readonly EmailBlocker[] }
  /** The one who wrote or scheduled an email cannot also approve it. */
  | { readonly code: 'marketing.second-person-needed' }
  | { readonly code: 'marketing.too-many-samples' }
  /** The calling admin has no confirmed address. */
  | { readonly code: 'marketing.sample-no-address' }
  | { readonly code: 'marketing.sample-not-sent' }
  /** The shop referral program is not open, so there is no link to draw (PR 3.5). */
  | { readonly code: 'marketing.referrals-closed' }
  /** An unknown or replaced invite code, or one of a shop that does not sell now. */
  | { readonly code: 'marketing.referral-code-not-found' }
  /** This shop cannot take part: approved already, brought by another, or its own code. */
  | { readonly code: 'marketing.referral-not-eligible' }
  | { readonly code: 'batch.too-large'; readonly max: number; readonly total?: number };
