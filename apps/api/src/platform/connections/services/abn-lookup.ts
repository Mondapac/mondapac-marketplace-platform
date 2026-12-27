import type { ConnectionService } from '../connection-service';

/**
 * ABN Lookup of the Australian Business Register: one GUID per Market. It reads a public register and
 * moves nothing.
 */
export const ABN_LOOKUP_CONNECTION: ConnectionService = {
  code: 'abn-lookup',
  scope: 'market',
  fields: [
    {
      code: 'guid',
      kind: 'secret',
      pattern: /^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12}$/,
    },
  ],
  highRisk: () => false,
  serverValues: (config, marketId) => {
    const { accessKeys } = config.abrLookup;
    return Object.hasOwn(accessKeys, marketId) ? { guid: accessKeys[marketId]! } : null;
  },
};
