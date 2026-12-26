import type { MissingPart, MyFile, RegisterResult } from './types.ts';

// The four setup steps in order (sign-up 1.5) and the routes of IA section 5.

/** The steps that hold details of the file; the fourth, "Check and send", sends them. */
export type DetailStepKey = 'business' | 'store' | 'address';
export type SetupStepKey = DetailStepKey | 'review';

export const SETUP_ROOT = '/account-setup';
export const REVIEW_HREF = `${SETUP_ROOT}/review`;
/** Opens the first step that is not finished: where Home sends a seller who is not approved yet. */
export const SETUP_CONTINUE = `${SETUP_ROOT}/continue`;

export const SETUP_STEPS: readonly { key: SetupStepKey; href: string }[] = [
  { key: 'business', href: `${SETUP_ROOT}/business-details` },
  { key: 'store', href: `${SETUP_ROOT}/store` },
  { key: 'address', href: `${SETUP_ROOT}/address` },
  { key: 'review', href: REVIEW_HREF },
];

/** Which step asks for each part of the application (the API's `STEP_OF_PART`). */
const STEP_OF_PART: Readonly<Record<MissingPart, DetailStepKey>> = {
  identifier: 'business',
  taxRegistration: 'business',
  businessName: 'business',
  phone: 'business',
  storeName: 'store',
  slug: 'store',
  activity: 'store',
  address: 'address',
  timezone: 'address',
};

export function stepHref(key: SetupStepKey): string {
  return SETUP_STEPS.find((step) => step.key === key)?.href ?? SETUP_ROOT;
}

/** Where "Save and continue" goes: the next step, or the account page after the last one. */
export function nextHref(key: SetupStepKey): string {
  return SETUP_STEPS[stepNumber(key)]?.href ?? SETUP_ROOT;
}

/** Where "Back" goes: the step before, or the account page from the first one. */
export function previousHref(key: SetupStepKey): string {
  return SETUP_STEPS[stepNumber(key) - 2]?.href ?? SETUP_ROOT;
}

export function stepNumber(key: SetupStepKey): number {
  return SETUP_STEPS.findIndex((step) => step.key === key) + 1;
}

/** How many details a step still asks for. */
export function leftIn(key: SetupStepKey, missing: readonly MissingPart[]): number {
  return missing.filter((part) => STEP_OF_PART[part] === key).length;
}

/**
 * The first step that is not finished; the last one once every detail is saved, or the first when
 * the register does not know the business number: nothing can be sent before that is put right.
 */
export function currentStep(
  missing: readonly MissingPart[],
  registerResult: RegisterResult | null = null,
): SetupStepKey {
  const unfinished = SETUP_STEPS.find((step) => leftIn(step.key, missing) > 0);
  return unfinished?.key ?? (registerResult === 'not-matched' ? 'business' : 'review');
}

/**
 * Where a seller who comes back lands: the first unfinished step while the application is being
 * filled in. In every other state the account page, which says what happened or what is waited for.
 */
export function landingHref(
  file: Pick<MyFile, 'status' | 'missing'> & Partial<Pick<MyFile, 'registerResult'>>,
): string {
  if (file.status === 'details-incomplete') {
    return file.missing.length === 0 ? SETUP_ROOT : stepHref(currentStep(file.missing));
  }
  if (file.status === 'outside-service-area' && file.missing.length > 0) {
    return stepHref(currentStep(file.missing));
  }
  return file.status === 'ready-to-submit'
    ? stepHref(currentStep(file.missing, file.registerResult))
    : SETUP_ROOT;
}
