import { IDENTITY_SIGN_IN_SWITCHES } from '../../identity/contracts/sign-in-switches.binding';

// Violation: only settings may bind identity's buyer sign-in switches.
export const binding = IDENTITY_SIGN_IN_SWITCHES;
