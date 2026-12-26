// Breaks sign-up-sources-contract-is-for-reporting-roll-up: any other module asks identity where
// accounts were created.
import { IDENTITY_SIGN_UP_SOURCES } from '../../identity/contracts/sign-up-sources.facade';

export const signUpSources = IDENTITY_SIGN_UP_SOURCES;
