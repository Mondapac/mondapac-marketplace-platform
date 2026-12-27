import type { ConnectionProbe } from '../connection-probe';
import type { ConnectionService } from '../connection-service';

/** The register's JSON lookup by ABN (https://abr.business.gov.au/json/); fixed in code. */
const LOOKUP_URL = 'https://abr.business.gov.au/json/AbnDetails.aspx';
/** A public number that stays registered: the Australian Taxation Office's own ABN. */
const TEST_ABN = '51824753556';
const CALLBACK = 'callback';

/** The fields of `callback({...})`, or null. Parsed, never evaluated. */
function answerOf(text: string): { readonly Abn?: unknown; readonly Message?: unknown } | null {
  const body = text.trim();
  if (!body.startsWith(`${CALLBACK}(`) || !body.endsWith(')')) return null;
  try {
    return JSON.parse(body.slice(CALLBACK.length + 1, -1)) as { Abn?: unknown; Message?: unknown };
  } catch {
    return null;
  }
}

/**
 * Asks the register for one fixed public ABN. The register refuses a GUID with a message about it
 * ("The GUID entered is not recognised as a Registered Party"); only the record asked for counts as
 * working.
 */
const probe: ConnectionProbe = async (values, ask) => {
  const query = new URLSearchParams({ abn: TEST_ABN, callback: CALLBACK, guid: values.guid! });
  const answer = await ask({
    url: `${LOOKUP_URL}?${query.toString()}`,
    headers: { accept: 'application/json, text/javascript' },
  });
  const record = answer?.status === 200 ? answerOf(answer.text) : null;
  if (typeof record?.Message === 'string' && /\bGUID\b/i.test(record.Message)) return 'refused';
  return typeof record?.Abn === 'string' && record.Abn.replace(/\s/g, '') === TEST_ABN
    ? 'working'
    : 'no-answer';
};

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
  usedIn: ({ sellers }) => sellers?.registerLookup.adapter === 'abr',
  highRisk: () => false,
  serverValues: (config, marketId) => {
    const { accessKeys } = config.abrLookup;
    return Object.hasOwn(accessKeys, marketId) ? { guid: accessKeys[marketId]! } : null;
  },
  probe,
};
