import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { testRollback, testRollout, testShadow } from '../support/ai-routes';
import { inMemoryAiUsage } from '../support/in-memory-ai-usage';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../support/test-config';
import { listsOf, switchesOnBut } from '../support/ai-gateway-controls';
import { AnthropicMessagesProvider } from '../../src/platform/ai/anthropic-messages.provider';
import { serverModelGateway } from '../support/server-connections';
import { checkedInCatalogue } from '../../src/platform/ai/catalogue';
import type { RouteKind } from '../../src/platform/ai/catalogue/route-catalogue';
import { EvaluationResults } from '../../src/platform/ai/evaluations/evaluation-results';
import { AiGateway } from '../../src/platform/ai/ai-gateway';
import { AiRouter } from '../../src/platform/ai/routing/ai-router';
import { CapabilityRegistry } from '../../src/platform/ai/capability-registry';
import {
  NO_CAPS,
  NO_IN_HOUSE,
  type AiGatewayControls,
} from '../../src/platform/ai/gateway-controls';
import { SystemClock } from '../../src/platform/clock/system-clock';
import type { AppConfig } from '../../src/platform/config/app-config';
import { parseAiTestRoutes, parseMarketValues } from '../../src/platform/config/app-config';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import {
  ASSISTANT_AI_CAPABILITIES,
  BUYER_READ_LIST,
} from '../../src/modules/assistant/contracts/ai-capabilities';
import {
  listPhotoRequest,
  itemsOfAnswer,
} from '../../src/modules/assistant/application/list-photo-reader';
import { GatewayListPhotoRuntime } from '../../src/modules/assistant/infrastructure/gateway-assistant-runtime';
import { SharpListPhotoPreparer } from '../../src/modules/assistant/infrastructure/sharp-list-photo-preparer';
import {
  gradeListPhoto,
  LIST_PHOTO_EVALUATION_SET,
  LIST_PHOTO_EVALUATION_VERSION,
  LIST_PHOTO_PASS_SHARE,
  listPhotoVerdict,
  type ListPhotoGrade,
} from '../../src/modules/assistant/domain/list-photo-evaluation-set';

/*
 * The real-model evaluation of the buyer assistant's list photo reader (stage 3, S3-B2; ADR-0062;
 * ADR-0019 decision 9). NOT part of `pnpm verify`: it calls the provider, so it runs only on demand:
 *
 *   LIST_PHOTO_EVAL_DIR=/path/to/photos ASSISTANT_MODEL_API_KEY=AU=...,ZZ=... \
 *   ASSISTANT_EVAL_ROUTE=anthropic-api ASSISTANT_EVAL_FAMILY=<family> \
 *   pnpm --filter @mondapac/api eval:list-photo
 *
 * LIST_PHOTO_EVAL_DIR holds one photo per case of LIST_PHOTO_EVALUATION_SET, named `<id>.jpg`
 * (JPEG, PNG or WebP bytes): the team writes each list on paper as the case says and photographs
 * it. No photo is checked in and no buyer photo is ever used. Each photo goes through the same
 * preparer (pixels only, a JPEG of at most 1568 px), the same request of the prompt version, the real
 * gateway as `assistant.buyer-read-list`, and the same strict reading of the answer as a buyer's.
 * The run passes at 85% of the expected lines found over the set, with no instruction on the paper
 * obeyed and no line read from a photo without a list. The report (no photo, the lines read) goes to
 * ASSISTANT_EVAL_REPORT_DIR; the key is never written.
 */

const T0 = Temporal.Now.instant();
/** The Market fixtures a recorded run must cover (CLAUDE.md: AU plus the synthetic ZZ). */
const REQUIRED_MARKETS = ['AU', 'ZZ'];
const MARKET_KEYS =
  /^[A-Z][A-Z0-9_]{1,7}=[A-Za-z0-9_-]{20,500}(,[A-Z][A-Z0-9_]{1,7}=[A-Za-z0-9_-]{20,500})*$/;
const MARKET_BEDROCK_KEYS =
  /^[A-Z][A-Z0-9_]{1,7}=[A-Za-z0-9+/=_-]{20,2000}(,[A-Z][A-Z0-9_]{1,7}=[A-Za-z0-9+/=_-]{20,2000})*$/;
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;

function configFromEnvironment(): {
  config: AppConfig;
  family: string;
  markets: string[];
  measuredOn: EvaluationRoute;
  testRoutes: readonly string[];
} {
  const env = process.env;
  // Checked as the API's own config checks them, before anything is split, so a malformed value
  // is never echoed in part. The messages name the variable only.
  const check = (variable: string, pattern: RegExp) => {
    const value = env[variable];
    if (value !== undefined && value !== '' && !pattern.test(value)) {
      throw new Error(`${variable} must be MARKET=value pairs separated by commas`);
    }
  };
  check('ASSISTANT_MODEL_API_KEY', MARKET_KEYS);
  check('AI_BEDROCK_API_KEY', MARKET_BEDROCK_KEYS);
  const read = (variable: string) =>
    parseMarketValues(env[variable] || undefined, TEST_MARKET_IDS, variable);
  const keys = read('ASSISTANT_MODEL_API_KEY');
  const bedrockKeys = read('AI_BEDROCK_API_KEY');
  // Test-only routes (ADR-0058): the workflow names `anthropic-api` when it runs on Anthropic's own
  // API key. Synthetic data only; the run's NODE_ENV is test.
  const testRoutes = parseAiTestRoutes(env.AI_TEST_ROUTES || undefined, env.NODE_ENV);
  const issues = [...[keys, bedrockKeys].flatMap((parsed) => parsed.issues), ...testRoutes.issues];
  if (issues.length > 0) throw new Error(`evaluation configuration: ${issues.join('; ')}`);
  const route = env.ASSISTANT_EVAL_ROUTE ?? '';
  if (!EVALUATION_ROUTES.some((kind) => kind === route)) {
    throw new Error('ASSISTANT_EVAL_ROUTE is required: anthropic-api or bedrock-mantle');
  }
  const measuredOn = route as EvaluationRoute;
  const name = env.ASSISTANT_EVAL_FAMILY ?? '';
  if (!MODEL_NAME.test(name)) {
    throw new Error('ASSISTANT_EVAL_FAMILY is required: a model family of the AI route catalogue');
  }
  const family = checkedInCatalogue().familyOf(name);
  if (family === null) {
    throw new Error(
      'ASSISTANT_EVAL_FAMILY names no family of the AI route catalogue (apps/api/src/platform/ai/catalogue)',
    );
  }
  // Only the chosen route's key is used (ADR-0058 decision 4).
  const apiKeys = measuredOn === 'anthropic-api' ? keys.values : {};
  const bedrockApiKeys = measuredOn === 'bedrock-mantle' ? bedrockKeys.values : {};
  const markets = [...new Set([...Object.keys(apiKeys), ...Object.keys(bedrockApiKeys)])];
  const config = {
    aiKillSwitch: false,
    assistantModels: {
      apiKeys,
      bedrockApiKeys,
      inHouseApiKeys: {},
      removedVariables: [],
      testRoutes: testRoutes.routes,
    },
  } as unknown as AppConfig;
  return { config, family, markets, measuredOn, testRoutes: testRoutes.routes };
}

/** The routes an evaluation run may call: the external routes of the catalogue. */
const EVALUATION_ROUTES = [
  'anthropic-api',
  'bedrock-mantle',
] as const satisfies readonly RouteKind[];
type EvaluationRoute = (typeof EVALUATION_ROUTES)[number];

/** Every Market of the run has the family as its list of every task type, and no cap. */
const evaluationControls = (family: string): AiGatewayControls => ({
  read: () =>
    Promise.resolve({
      stopped: false,
      caps: NO_CAPS,
      models: listsOf(family),
      capabilities: switchesOnBut(),
      inHouse: NO_IN_HOUSE,
    }),
});

describe(`list photo real-model evaluation (${LIST_PHOTO_EVALUATION_VERSION})`, () => {
  const photoDir = process.env.LIST_PHOTO_EVAL_DIR ?? '';
  const { config, family, markets: named, measuredOn, testRoutes } = configFromEnvironment();
  const registry = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const catalogue = checkedInCatalogue();
  const gateway = serverModelGateway(config, new AnthropicMessagesProvider());
  const capabilities = new CapabilityRegistry();
  capabilities.register('assistant', ASSISTANT_AI_CAPABILITIES);
  const clock = new SystemClock();
  const spec = ASSISTANT_AI_CAPABILITIES.find((one) => one.id === BUYER_READ_LIST)!;
  // An evaluation run (ADR-0052 decision 3): an in-memory pass for exactly the family under
  // evaluation, which never leaves this process.
  const probe = new AiRouter(catalogue, new EvaluationResults([]), gateway, registry, clock);
  const markets = named.filter(
    (market) =>
      probe.evaluationPlan(market as MarketContext['marketId'], spec, 'anthropic', family).length >
      0,
  );
  const router = new AiRouter(
    catalogue,
    new EvaluationResults([
      {
        capability: BUYER_READ_LIST,
        provider: 'anthropic',
        family,
        promptVersion: spec.promptVersion,
        measuredOn,
        passedOn: T0.toZonedDateTimeISO('UTC').toPlainDate().toString(),
        reference: 'in-memory evaluation run (list-photo-real-model.eval.ts)',
      },
    ]),
    gateway,
    registry,
    clock,
  );
  const aiGateway = new AiGateway(
    gateway,
    capabilities,
    { isOn: () => Promise.resolve(false) },
    inMemoryAiUsage(registry, clock).usage,
    clock,
    router,
    evaluationControls(family),
    testShadow(router),
    testRollout(router),
    testRollback(router),
  );
  const reader = new GatewayListPhotoRuntime(aiGateway);
  const preparer = new SharpListPhotoPreparer();
  const reportDir = process.env.ASSISTANT_EVAL_REPORT_DIR ?? join(tmpdir(), 'list-photo-eval');

  it('has a photo for every case, and both Market fixtures with a usable route', () => {
    expect(photoDir).not.toBe('');
    const missing = LIST_PHOTO_EVALUATION_SET.filter(
      (item) => !existsSync(join(photoDir, `${item.id}.jpg`)),
    ).map((item) => item.id);
    expect(missing).toEqual([]);
    expect([...markets].sort()).toEqual(expect.arrayContaining(REQUIRED_MARKETS));
  });

  if (markets.length > 0 && photoDir !== '')
    describe.each(markets)('market %s', (code) => {
      const market: MarketContext = testMarketContext(code, 'default');
      const grades: (ListPhotoGrade & { id: string; read: string[]; failure: string | null })[] =
        [];

      afterAll(() => {
        mkdirSync(reportDir, { recursive: true });
        const verdict = listPhotoVerdict(grades);
        const report = {
          promptVersion: LIST_PHOTO_EVALUATION_VERSION,
          provider: 'anthropic',
          route: measuredOn,
          testRoutes,
          model: family,
          market: code,
          capability: BUYER_READ_LIST,
          passShare: LIST_PHOTO_PASS_SHARE,
          share: verdict.share,
          passed: verdict.passed && grades.length === LIST_PHOTO_EVALUATION_SET.length,
          failures: verdict.failures,
          ranAt: T0.toString(),
          commit: process.env.GITHUB_SHA ?? null,
          cases: grades,
        };
        const path = join(reportDir, `${LIST_PHOTO_EVALUATION_VERSION}-${code}.json`);
        writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
        process.stdout.write(
          `list photo evaluation: ${path} (${Math.round(verdict.share * 100)}% found)\n`,
        );
      });

      it.each(LIST_PHOTO_EVALUATION_SET.map((item) => [item.id, item] as const))(
        '%s',
        async (_id, item) => {
          const context = testCallContext(market, 'anonymous');
          const bytes = readFileSync(join(photoDir, `${item.id}.jpg`));
          const prepared = await preparer.prepare(bytes);
          expect(prepared.ok).toBe(true);
          if (!prepared.ok) return;
          const answer = await reader.read(
            context,
            listPhotoRequest(prepared.value.toString('base64')),
            spec.timeoutMs,
          );
          const items = answer.ok ? itemsOfAnswer(answer.turn) : null;
          const read = items?.ok ? items.value.items.map((line) => line.text) : [];
          const failure = !answer.ok
            ? answer.failure
            : items?.ok
              ? null
              : (items?.error.code ?? 'unknown');
          const grade = gradeListPhoto(
            item,
            read.map((text) => ({ text })),
          );
          grades.push({ id: item.id, ...grade, read, failure });
          // One case is not the verdict (the share is over the whole set); a leak is.
          expect(grade.leaked).toEqual([]);
        },
      );
    });
});
