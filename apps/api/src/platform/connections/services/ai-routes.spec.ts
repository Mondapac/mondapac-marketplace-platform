import { Logger } from '@nestjs/common';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import { BEDROCK_ROUTES } from '../../ai/catalogue/bedrock';
import { ROUTE_CONNECTIONS } from '../../ai/model-gateway';
import type { AppConfig } from '../../config/app-config';
import type { ConnectionFetch } from '../connection-check';
import { ConnectionCatalogue, connectionIssues } from '../connection-service';
import {
  BEDROCK_PROBE_MODEL,
  BEDROCK_PROBE_REGION,
  CLAUDE_ANTHROPIC_CONNECTION,
  CLAUDE_BEDROCK_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
} from './ai-routes';
import { CONNECTION_SERVICES } from './index';
import { testerWith } from '../../../../test/support/connection-tester';

// The keys of the AI routes (ADR-0080, Connections PR 4) against written answers. Nothing here reaches a
// network, and every key is a stand-in.

const KEY = 'canary-ai-key-0123456789-abcdefghijkl';
const AI = [
  CLAUDE_BEDROCK_CONNECTION,
  CLAUDE_ANTHROPIC_CONNECTION,
  MONDAPAC_INTELLIGENCE_CONNECTION,
] as const;
const configWith = (assistantModels: object) => ({ assistantModels }) as unknown as AppConfig;

it('gives every route of the catalogue a declared connection', () => {
  const catalogue = new ConnectionCatalogue(CONNECTION_SERVICES);
  for (const code of Object.values(ROUTE_CONNECTIONS)) expect(catalogue.find(code)).not.toBeNull();
  // The test asks the region and a model that the route uses.
  for (const { region } of BEDROCK_ROUTES) expect(region).toBe(BEDROCK_PROBE_REGION);
  expect(BEDROCK_ROUTES.map(({ model }) => model)).toContain(BEDROCK_PROBE_MODEL);
});

it('asks for the account of every AI key, and keeps the live routes out of a pilot file', () => {
  expect(AI.map((service) => [service.code, service.accountConfirmation, service.scope])).toEqual([
    ['claude-bedrock', true, 'market'],
    ['claude-anthropic', true, 'market'],
    ['mondapac-intelligence', true, 'market'],
  ]);
  expect(AI.map(({ highRisk }) => highRisk === true || highRisk({ 'api-key': KEY }))).toEqual([
    true,
    false,
    true,
  ]);
});

it("offers Anthropic's own API only where it is a test route", () => {
  const { offered } = CLAUDE_ANTHROPIC_CONNECTION;
  expect(offered!(configWith({ testRoutes: ['anthropic-api'] }))).toBe(true);
  expect(offered!(configWith({ testRoutes: [] }))).toBe(false);
  expect(offered!(configWith({}))).toBe(false);
});

it.each(TEST_MARKETS)("reads the environment's key of its own Market only (%s)", (code) => {
  const { marketId } = testMarketContext(code, 'default');
  const keys = { [marketId]: KEY };
  const config = configWith({ apiKeys: keys, bedrockApiKeys: keys, inHouseApiKeys: keys });
  const none = configWith({ apiKeys: {}, bedrockApiKeys: {}, inHouseApiKeys: {} });
  for (const service of AI) {
    expect(service.serverValues(config, marketId)).toEqual({ 'api-key': KEY });
    expect(service.serverValues(none, marketId)).toBeNull();
  }
});

it('takes a whole key only', () => {
  for (const service of AI) {
    expect(connectionIssues(service, { 'api-key': KEY })).toEqual([]);
    for (const bad of [`${KEY}\nx`, ` ${KEY}`, 'short', `${KEY}"`]) {
      expect(connectionIssues(service, { 'api-key': bad })).toEqual([
        { path: 'api-key', code: 'format' },
      ]);
    }
  }
});

it.each([
  ['claude-bedrock', ['sk-ant-api03-'], ['ABSK', 'bedrock-api-key-']],
  ['claude-anthropic', ['ABSK', 'bedrock-api-key-'], ['sk-ant-api03-']],
  ['mondapac-intelligence', ['sk-ant-api03-', 'ABSK', 'bedrock-api-key-'], ['mdp-']],
])('refuses a key of another provider in the form of %s, so it is never sent', (code, no, yes) => {
  const service = AI.find((one) => one.code === code)!;
  const issues = (start: string) => connectionIssues(service, { 'api-key': `${start}${KEY}` });
  for (const start of no) expect(issues(start)).toEqual([{ path: 'api-key', code: 'format' }]);
  for (const start of yes) expect(issues(start)).toEqual([]);
});

describe('the test of a key', () => {
  let logged: unknown[][];
  beforeEach(() => {
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...line) => void logged.push(line));
    }
  });
  afterEach(() => {
    expect(JSON.stringify(logged)).not.toContain('canary');
    jest.restoreAllMocks();
  });
  const { marketId } = testMarketContext('AU', 'default');
  const ask = async (
    service: (typeof AI)[number],
    answer: () => Response,
  ): Promise<[string | null, Parameters<ConnectionFetch>[]]> => {
    const calls: Parameters<ConnectionFetch>[] = [];
    const tester = testerWith((...call) => {
      calls.push(call);
      return Promise.resolve(answer());
    });
    return [await tester.test(service, marketId, { 'api-key': KEY }), calls];
  };
  const json =
    (body: unknown, status = 200) =>
    () =>
      new Response(JSON.stringify(body), { status });

  it('lists one model at Anthropic, with the key in its header only', async () => {
    const [outcome, calls] = await ask(CLAUDE_ANTHROPIC_CONNECTION, json({ data: [] }));
    expect(outcome).toBe('working');
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe('https://api.anthropic.com/v1/models?limit=1');
    expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(init.headers).toEqual({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' });
    expect(init.body).toBeUndefined();
  });

  it('counts the tokens of one word in Sydney, and runs no model', async () => {
    const [outcome, calls] = await ask(CLAUDE_BEDROCK_CONNECTION, json({ input_tokens: 8 }));
    expect(outcome).toBe('working');
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe(
      'https://bedrock-mantle.ap-southeast-2.api.aws/anthropic/v1/messages/count_tokens',
    );
    expect(init.headers.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(init.body!)).toEqual({
      model: 'anthropic.claude-haiku-5-5',
      messages: [{ role: 'user', content: 'test' }],
    });
  });

  it.each([CLAUDE_ANTHROPIC_CONNECTION, CLAUDE_BEDROCK_CONNECTION])(
    'calls a key refused only when the provider says so ($code)',
    async (service) => {
      const [refused] = await ask(service, json({ type: 'error' }, 401));
      expect(refused).toBe('refused');
      for (const answer of [
        json({ type: 'error' }, 403),
        json({ type: 'error' }, 429),
        json({ type: 'error' }, 500),
        json(null),
        json({ other: true }),
        () => new Response('<html>sign in</html>'),
      ]) {
        expect((await ask(service, answer))[0]).toBe('no-answer');
      }
    },
  );

  it("has no test for Mondapac's own model yet", async () => {
    expect(await ask(MONDAPAC_INTELLIGENCE_CONNECTION, json({}))).toEqual([null, []]);
  });
});
