import { Temporal } from '@mondapac/shared-kernel';
import { DRAFT_PARTS, type DraftPart } from './draft-parts';
import { NO_STEP_COMPLETED, SETUP_STEPS, STEP_OF_PART, stampCompletedSteps } from './setup-steps';

const T1 = Temporal.Instant.from('2026-12-26T00:00:00Z');
const T2 = T1.add({ hours: 3 });
const partsOf = (step: string) => DRAFT_PARTS.filter((part) => STEP_OF_PART[part] === step);

describe('the times of the setup steps (sign-up 1.5)', () => {
  it('gives every step at least one part of the draft', () => {
    for (const step of SETUP_STEPS) expect(partsOf(step).length).toBeGreaterThan(0);
  });

  it.each(SETUP_STEPS)('stamps %s only when its last part is there', (step) => {
    const parts = partsOf(step);
    const last = parts.slice(-1);
    // One part left before this save, or still one left after it.
    expect(stampCompletedSteps(NO_STEP_COMPLETED, last, [], T1)).toEqual({
      ...NO_STEP_COMPLETED,
      [step]: T1,
    });
    expect(stampCompletedSteps(NO_STEP_COMPLETED, parts, last, T1)).toEqual(NO_STEP_COMPLETED);
  });

  it('stamps two steps that one save completes', () => {
    const before: DraftPart[] = ['businessName', 'phone', 'storeName'];
    expect(stampCompletedSteps(NO_STEP_COMPLETED, before, [], T1)).toEqual({
      business: T1,
      store: T1,
      address: null,
    });
  });

  it('never moves or clears a time', () => {
    const times = { ...NO_STEP_COMPLETED, store: T1 };
    expect(stampCompletedSteps(times, [], ['storeName'], T2)).toBe(times);
    expect(stampCompletedSteps(times, ['storeName'], [], T2)).toBe(times);
  });

  it('leaves a step without a time when it was complete before the times were kept', () => {
    expect(stampCompletedSteps(NO_STEP_COMPLETED, ['address'], [], T1).business).toBeNull();
    expect(stampCompletedSteps(NO_STEP_COMPLETED, [], [], T1)).toBe(NO_STEP_COMPLETED);
  });
});
