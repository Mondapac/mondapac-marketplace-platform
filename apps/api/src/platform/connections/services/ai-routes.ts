import { API_KEY, BEDROCK_KEY, IN_HOUSE_KEY } from '../../config/app-config';
import type { MarketId } from '@mondapac/shared-kernel';
import type { ConnectionAsk, ConnectionCheckOutcome, ConnectionProbe } from '../connection-probe';
import type { ConnectionService, PlainConnectionValues } from '../connection-service';

// The keys of the AI Gateway's routes (ADR-0052), one per Market. A key switches nothing on: the data
// terms, the residency regions, the evaluation, the AI Gateway's own switches and `AI_KILL_SWITCH`
// decide as before. Each new key waits for the confirmation of its account, because the provider's
// no-retention terms hold for Mondapac's own account only (ADR-0080 decision 8).

const KEY = 'api-key';
/** How the keys of the outside providers begin. */
const ANTHROPIC_START = 'sk-ant-';
const BEDROCK_STARTS = ['ABSK', 'bedrock-api-key-'];
/** The whole value, and not a key of the form beside this one: a test would send it to a stranger. */
const whole = (pattern: string, strangers: readonly string[]): RegExp =>
  new RegExp(`^(?!${strangers.join('|')})(?:${pattern})$`);
const keyOf = (
  keys: Readonly<Record<string, string>>,
  marketId: MarketId,
): PlainConnectionValues | null =>
  Object.hasOwn(keys, marketId) ? { [KEY]: keys[marketId]! } : null;

/** 401: the key is not accepted. A 403 can be about a right or a model, so it is not certain. */
function outcomeOf(
  answer: Awaited<ReturnType<ConnectionAsk>>,
  works: (body: Readonly<Record<string, unknown>>) => boolean,
): ConnectionCheckOutcome {
  if (answer?.status === 401) return 'refused';
  if (answer?.status !== 200) return 'no-answer';
  try {
    const body: unknown = JSON.parse(answer.text);
    return typeof body === 'object' && body !== null && works(body as Record<string, unknown>)
      ? 'working'
      : 'no-answer';
  } catch {
    return 'no-answer';
  }
}

const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models?limit=1';

/** Lists one model name. Free, and no text is sent. */
const anthropicProbe: ConnectionProbe = async (values, ask) =>
  outcomeOf(
    await ask({
      url: ANTHROPIC_MODELS_URL,
      headers: { 'x-api-key': values[KEY]!, 'anthropic-version': ANTHROPIC_VERSION },
    }),
    ({ data }) => Array.isArray(data),
  );

/** The region of every Bedrock row of the catalogue; ai-routes.spec compares them. */
export const BEDROCK_PROBE_REGION = 'ap-southeast-2';
/** A model of the catalogue; ai-routes.spec checks it. */
export const BEDROCK_PROBE_MODEL = 'anthropic.claude-haiku-5-5';
const BEDROCK_COUNT_URL = `https://bedrock-mantle.${BEDROCK_PROBE_REGION}.api.aws/anthropic/v1/messages/count_tokens`;

/**
 * Counts the tokens of one fixed word. No model runs, and the key's policy allows it
 * (docs/security/runbooks/ai-bedrock-sydney-route.md).
 */
const bedrockProbe: ConnectionProbe = async (values, ask) =>
  outcomeOf(
    await ask({
      url: BEDROCK_COUNT_URL,
      method: 'POST',
      headers: {
        authorization: `Bearer ${values[KEY]!}`,
        'anthropic-version': ANTHROPIC_VERSION,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: BEDROCK_PROBE_MODEL,
        messages: [{ role: 'user', content: 'test' }],
      }),
    }),
    (body) => typeof body.input_tokens === 'number',
  );

/** Claude through Amazon Bedrock in Sydney: the route for buyers' and sellers' text. */
export const CLAUDE_BEDROCK_CONNECTION: ConnectionService = {
  code: 'claude-bedrock',
  scope: 'market',
  fields: [{ code: KEY, kind: 'secret', pattern: whole(BEDROCK_KEY, [ANTHROPIC_START]) }],
  highRisk: () => true,
  serverValues: (config, marketId) => keyOf(config.assistantModels.bedrockApiKeys, marketId),
  probe: bedrockProbe,
  accountConfirmation: true,
};

/**
 * Claude at Anthropic itself: a test route for synthetic text (ADR-0058), so it is offered only where
 * `AI_TEST_ROUTES` names it, never in production.
 */
export const CLAUDE_ANTHROPIC_CONNECTION: ConnectionService = {
  code: 'claude-anthropic',
  scope: 'market',
  fields: [{ code: KEY, kind: 'secret', pattern: whole(API_KEY, BEDROCK_STARTS) }],
  highRisk: () => false,
  serverValues: (config, marketId) => keyOf(config.assistantModels.apiKeys, marketId),
  probe: anthropicProbe,
  offered: (config) => (config.assistantModels.testRoutes ?? []).includes('anthropic-api'),
  accountConfirmation: true,
};

/**
 * Mondapac's own model. It has no test yet: its address is a row of the route catalogue, which is
 * empty until the first model version is released (FE-20261227-connections-in-house-key-test).
 */
export const MONDAPAC_INTELLIGENCE_CONNECTION: ConnectionService = {
  code: 'mondapac-intelligence',
  scope: 'market',
  fields: [
    {
      code: KEY,
      kind: 'secret',
      pattern: whole(IN_HOUSE_KEY, [ANTHROPIC_START, ...BEDROCK_STARTS]),
    },
  ],
  highRisk: () => true,
  serverValues: (config, marketId) => keyOf(config.assistantModels.inHouseApiKeys, marketId),
  accountConfirmation: true,
};
