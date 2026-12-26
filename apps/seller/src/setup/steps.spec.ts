import { describe, expect, it } from 'vitest';
import { settingsRedirects } from '../../next.config.ts';
import {
  currentStep,
  landingHref,
  nextHref,
  previousHref,
  SETUP_ROOT,
  SETUP_STEPS,
  stepNumber,
} from './steps.ts';
import type { MissingPart, MyFile } from './types.ts';

const file = (status: MyFile['status'], missing: MissingPart[] = []) => ({
  status,
  missing,
});

describe('the setup steps', () => {
  it('go from one to the next and back', () => {
    expect(SETUP_STEPS.map((step) => stepNumber(step.key))).toEqual([1, 2, 3, 4]);
    expect(nextHref('business')).toBe('/account-setup/store');
    expect(nextHref('address')).toBe('/account-setup/review');
    expect(nextHref('review')).toBe(SETUP_ROOT);
    expect(previousHref('business')).toBe(SETUP_ROOT);
    expect(previousHref('review')).toBe('/account-setup/address');
  });

  it('the first unfinished one is the first with a detail missing', () => {
    expect(currentStep(['timezone', 'slug', 'phone'])).toBe('business');
    expect(currentStep(['timezone', 'activity'])).toBe('store');
    expect(currentStep(['timezone'])).toBe('address');
    expect(currentStep([])).toBe('review');
    // A number the register does not know holds the application back.
    expect(currentStep([], 'not-matched')).toBe('business');
    expect(currentStep(['slug'], 'not-matched')).toBe('store');
  });

  it('a seller who comes back lands where they stopped, or on the account page', () => {
    expect(landingHref(file('details-incomplete', ['identifier', 'slug']))).toBe(
      '/account-setup/business-details',
    );
    expect(landingHref(file('outside-service-area', ['slug']))).toBe('/account-setup/store');
    expect(landingHref(file('ready-to-submit'))).toBe('/account-setup/review');
    expect(landingHref({ ...file('ready-to-submit'), registerResult: 'not-matched' })).toBe(
      '/account-setup/business-details',
    );
    for (const status of [
      'awaiting-review',
      'not-approved',
      'suspended',
      'approved',
      'file-check-needed',
    ] as const) {
      expect(landingHref(file(status))).toBe(SETUP_ROOT);
    }
    // What happened is said on the account page first.
    expect(landingHref(file('changes-needed', ['slug']))).toBe(SETUP_ROOT);
    expect(landingHref(file('outside-service-area'))).toBe(SETUP_ROOT);
    // All details there, yet not ready (the number did not match): the account page says which.
    expect(landingHref(file('details-incomplete'))).toBe(SETUP_ROOT);
  });

  it('the addresses of the five old steps lead to a step that exists', () => {
    const steps = new Set(SETUP_STEPS.map((step) => step.href));
    const old = settingsRedirects.filter(({ source }) => source.startsWith(SETUP_ROOT));
    expect(old.map(({ source }) => source)).toEqual([
      '/account-setup/business-number',
      '/account-setup/business-activity',
      '/account-setup/web-address',
    ]);
    for (const { source, destination } of old) {
      expect(steps.has(destination)).toBe(true);
      expect(steps.has(source)).toBe(false);
    }
  });
});
