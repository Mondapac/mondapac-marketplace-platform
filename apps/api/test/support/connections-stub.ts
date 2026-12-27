import type { Connections } from '../../src/platform/connections/connections';

/** The key store for an adapter that only asks for the state of its service in a Market. */
export const connectionsWith = (stateOf: Connections['stateOf']): Connections => ({
  stateOf,
  siteStateOf: (service) => {
    throw new Error(`${service} was asked for the whole site`);
  },
  signedWith: () => false,
});
