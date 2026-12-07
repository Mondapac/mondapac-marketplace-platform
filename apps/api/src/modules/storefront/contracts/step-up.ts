import type { StepUpActionDeclaration } from '../../../platform/authz';

/**
 * The step-up actions the storefront owns (issue #491). `storefront.seo.change-protected`: a platform
 * admin presents a fresh two-step code (`POST identity/admin/step-up/verify`) before changing the
 * fields of the SEO settings that need `storefront.seo.manage` (indexing, logo, business details,
 * verification codes, analytics id). Guarded on `PUT storefront/admin/seo/protected` with
 * `@RequiresStepUp`; the same proof is spent in the unit of the change, also when a restore
 * brings back such a field.
 */
export const STOREFRONT_STEP_UP_ACTIONS: readonly StepUpActionDeclaration[] = [
  {
    // A legal page (terms, privacy, seller terms) goes live only with a fresh two-step code of
    // the second admin who publishes it (footer pages phase 0; Hassan, PR 1753).
    key: 'storefront.legal-page.publish',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
  {
    key: 'storefront.seo.change-protected',
    defaultRequired: true,
    locked: true,
    audience: 'admin',
  },
];

export const STOREFRONT_SEO_PROTECTED_STEP_UP = 'storefront.seo.change-protected';

/** Spent by `storefront.publish-page` when the page is a legal page. */
export const STOREFRONT_LEGAL_PAGE_PUBLISH_STEP_UP = 'storefront.legal-page.publish';
