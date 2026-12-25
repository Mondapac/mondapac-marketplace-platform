// What the parts of the local Stripe stand-in share. The keys are fixed, public and worth nothing: they
// only have the shape of test-mode keys, and Stripe knows none of them.
export const STAND_IN_PORT = 4010;
export const STAND_IN_ORIGIN = `http://127.0.0.1:${STAND_IN_PORT}`;
export const STAND_IN_SECRET_KEY = 'sk_test_LOCALSTANDIN0000';
export const STAND_IN_PUBLISHABLE_KEY = 'pk_test_LOCALSTANDIN0000';
export const STAND_IN_CONFIGURATION = 'pmc_LOCALSTANDIN0000';
