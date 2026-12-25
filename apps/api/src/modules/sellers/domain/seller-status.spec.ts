import {
  mayApplyAgainOf,
  onboardingStepsOf,
  sellerStatusOf,
  type StatusInput,
} from './seller-status';

// What the seller sees (sellers design 3.3; ux 3.3) and the steps card of S1 (ID 8.5; slice 5b):
// pure rules over the access state `identity` reports and the facts of the file. Nothing here
// names a Market; the Market-specific facts arrive as inputs.

const base: StatusInput = {
  access: 'pending',
  hasApprovedRevision: false,
  changesRequested: false,
  hasPendingOnboardingRevision: false,
  missing: [],
  outsideServiceArea: false,
  registerNegative: false,
  reapplyLimitReached: null,
};

describe('sellerStatusOf (design 3.3)', () => {
  it.each([
    ['details-incomplete', { missing: ['phone'] }],
    ['ready-to-submit', {}],
    ['outside-service-area', { outsideServiceArea: true }],
    ['outside-service-area', { outsideServiceArea: true, missing: ['slug'] }],
    ['awaiting-review', { hasPendingOnboardingRevision: true }],
    ['awaiting-review', { hasPendingOnboardingRevision: true, missing: ['slug'] }],
    ['not-approved', { access: 'rejected' }],
    ['not-approved', { access: 'rejected', reapplyLimitReached: false }],
    ['not-approved', { access: 'rejected', changesRequested: true }],
    ['not-approved', { access: 'rejected', reapplyLimitReached: true }],
    ['not-approved', { access: 'rejected', reapplyLimitReached: true, outsideServiceArea: true }],
    // The flag means nothing outside the rejected state.
    ['approved', { access: 'approved', hasApprovedRevision: true, reapplyLimitReached: true }],
    ['not-approved', { access: 'rejected', outsideServiceArea: true }],
    ['awaiting-review', { access: 'rejected', hasPendingOnboardingRevision: true }],
    // An open changes request (ADR-0071 decision 1.8); a newer submission or the area comes first.
    ['changes-needed', { changesRequested: true }],
    ['changes-needed', { changesRequested: true, missing: ['slug'] }],
    ['awaiting-review', { changesRequested: true, hasPendingOnboardingRevision: true }],
    ['outside-service-area', { changesRequested: true, outsideServiceArea: true }],
    ['approved', { access: 'approved', hasApprovedRevision: true }],
    ['file-check-needed', { access: 'approved' }],
    ['suspended', { access: 'suspended', hasApprovedRevision: true }],
    ['suspended', { access: 'suspended' }],
  ] as const)('is %s for %j', (code, patch) => {
    expect(sellerStatusOf({ ...base, ...(patch as Partial<StatusInput>) })).toBe(code);
  });

  it('does not let a definite register negative change the status (the step carries it)', () => {
    expect(sellerStatusOf({ ...base, registerNegative: true })).toBe('ready-to-submit');
  });
});

describe('mayApplyAgainOf (ADR-0071 decision 1.8)', () => {
  it.each([
    [true, 'rejected', false],
    [true, 'rejected', null],
    [false, 'rejected', true],
    [null, 'pending', null],
    [null, 'approved', true],
    [null, 'suspended', true],
  ] as const)('is %s for %s with the limit reached %s', (answer, access, reapplyLimitReached) => {
    expect(mayApplyAgainOf({ access, reapplyLimitReached })).toBe(answer);
  });
});

describe('onboardingStepsOf (ID 8.5; ux S1)', () => {
  it('leaves the submit step to a seller asked for changes', () => {
    const input = { ...base, changesRequested: true };

    const steps = onboardingStepsOf(input, sellerStatusOf(input));

    expect(steps[steps.length - 1]?.state).toBe('to-do');
  });

  it('leaves the submit step to a rejected seller who may apply again', () => {
    const input = { ...base, access: 'rejected', reapplyLimitReached: false } as const;

    const steps = onboardingStepsOf(input, sellerStatusOf(input));

    expect(steps[steps.length - 1]?.state).toBe('to-do');
  });

  it('holds the submit step back for a seller with no re-application left', () => {
    const input = { ...base, access: 'rejected', reapplyLimitReached: true } as const;

    const steps = onboardingStepsOf(input, sellerStatusOf(input));

    expect(steps[steps.length - 1]?.state).toBe('waiting');
  });

  const keys = (steps: ReturnType<typeof onboardingStepsOf>) =>
    steps.map((step) => [step.titleKey, step.state]);

  it('lists the six steps of sellers, owned by sellers', () => {
    const steps = onboardingStepsOf(base, 'ready-to-submit');

    expect(steps.map((step) => step.titleKey)).toEqual([
      'sellers.steps.business',
      'sellers.steps.activity',
      'sellers.steps.address',
      'sellers.steps.number',
      'sellers.steps.slug',
      'sellers.steps.submit',
    ]);
    expect(new Set(steps.map((step) => step.owningModule))).toEqual(new Set(['sellers']));
  });

  it('shows a complete draft as five done steps and the submit step as the one action', () => {
    expect(keys(onboardingStepsOf(base, 'ready-to-submit'))).toEqual([
      ['sellers.steps.business', 'done'],
      ['sellers.steps.activity', 'done'],
      ['sellers.steps.address', 'done'],
      ['sellers.steps.number', 'done'],
      ['sellers.steps.slug', 'done'],
      ['sellers.steps.submit', 'to-do'],
    ]);
  });

  it('counts the fields left of a step and holds the submit step back', () => {
    const input = { ...base, missing: ['storeName', 'phone', 'address', 'timezone'] } as const;

    const steps = onboardingStepsOf(input, 'details-incomplete');

    expect(steps[0]).toMatchObject({ state: 'to-do', fieldsLeft: 2 });
    expect(steps[2]).toMatchObject({ state: 'to-do', fieldsLeft: 2 });
    expect(steps[3]).toMatchObject({ state: 'done', fieldsLeft: null });
    expect(steps[5]).toMatchObject({ state: 'waiting', fieldsLeft: null });
  });

  it('asks for attention on the address outside the area and holds the submit step', () => {
    const steps = onboardingStepsOf({ ...base, outsideServiceArea: true }, 'outside-service-area');

    expect(steps[2]!.state).toBe('needs-attention');
    expect(steps[5]!.state).toBe('waiting');
  });

  it('asks for attention on the number after a definite register negative, with no value', () => {
    const steps = onboardingStepsOf({ ...base, registerNegative: true }, 'ready-to-submit');

    expect(steps[3]).toMatchObject({ state: 'needs-attention' });
    expect(steps[5]!.state).toBe('waiting');
    expect(JSON.stringify(steps)).not.toMatch(/not-found|cancelled/);
  });

  it('marks the number step to-do when it is missing, whether or not the Market requires it', () => {
    const steps = onboardingStepsOf({ ...base, missing: ['identifier'] }, 'details-incomplete');

    expect(steps[3]).toMatchObject({ state: 'to-do', fieldsLeft: 1 });
  });

  it('shows every step done and the submit step done once a submission waits', () => {
    const steps = onboardingStepsOf(
      { ...base, hasPendingOnboardingRevision: true },
      'awaiting-review',
    );

    expect(steps.every((step) => step.state === 'done')).toBe(true);
  });

  it('holds the submit step back while the seller is suspended or not yet reviewable', () => {
    const steps = onboardingStepsOf({ ...base, access: 'suspended' }, 'suspended');

    expect(steps[5]!.state).toBe('waiting');
  });
});
