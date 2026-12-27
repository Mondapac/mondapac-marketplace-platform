import { Inject, Injectable, Logger } from '@nestjs/common';
import type { MarketId } from '@mondapac/shared-kernel';
import type { AiTestRouteKind, AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { CONNECTIONS, type Connections } from '../connections/connections';
import type { ModelTokenPrice, RouteKind, RouteRow } from './catalogue/route-catalogue';
import {
  MODEL_PROVIDER,
  ModelProviderError,
  type ModelProvider,
  type ModelRequest,
  type ModelTurn,
} from './model-provider';

export type { ModelTokenPrice };

/**
 * Compile-time check: every test-only route name the config accepts (`AI_TEST_ROUTE_KINDS`,
 * ADR-0058) is a route of the catalogue. A name outside `RouteKind` fails the typecheck here.
 */
export type TestRoutesAreRoutes = AiTestRouteKind extends RouteKind ? true : never;
export const TEST_ROUTES_ARE_ROUTES: TestRoutesAreRoutes = true;

/**
 * Whose key each route uses: the connection's code (ADR-0080, `platform/connections/services/ai-routes`).
 * Its value comes from the Connections page or, while the page never held it, from the environment.
 */
export const ROUTE_CONNECTIONS: Readonly<Record<RouteKind, string>> = {
  'anthropic-api': 'claude-anthropic',
  'bedrock-mantle': 'claude-bedrock',
  'in-house-http': 'mondapac-intelligence',
};

/**
 * How one call on one route ended. `rate-limited`, `unavailable` (a server error or no answer)
 * and `timeout` let the router move to the next route; `rejected` (the provider refused the
 * request itself) does not, as the same model on another route would refuse it too.
 */
export type ModelCall =
  | { readonly ok: true; readonly turn: ModelTurn }
  | { readonly ok: false; readonly failure: 'not-configured' }
  | {
      readonly ok: false;
      readonly failure: 'timeout' | 'unavailable' | 'rate-limited' | 'rejected';
    };

/**
 * The one model entry point (ADR-0019 decision 6, R7): only files on the allow-list of the
 * boundary rule `model-entry-only-from-the-allow-list` import it. It calls one catalogue route row
 * (ADR-0052) with that route's server key for the Market; the key never leaves this class: callers
 * learn only whether a Market has one. Which row to call is the router's choice (`routing/`).
 *
 * The key of a route is asked of {@link Connections} at each use and never kept (ADR-0080): the one an
 * admin saved and confirmed on the Connections page or, while that page never held the route,
 * `ASSISTANT_MODEL_API_KEY` (`anthropic-api`), `AI_BEDROCK_API_KEY` (`bedrock-mantle`) or
 * `AI_IN_HOUSE_API_KEY` (`in-house-http`, G6a), per Market. A key only makes a route callable: it lifts
 * none of the router's conditions. Which models a task type uses is the Market's priority
 * list in settings (G4b), never configuration: the model tiers and their variables
 * (`ASSISTANT_MODEL_FAST`, `_BALANCED`) are gone since G4d1; one still set is logged once as
 * `ai.config.removed` (its name, never its value) and ignored. Prices come from the catalogue only.
 *
 * `AI_KILL_SWITCH` (ADR-0026 decision 8) makes every Market not configured: nothing is called.
 *
 * Callers never call it inside a UnitOfWork (decision 6): a slow provider must not hold a
 * database transaction. A call is cut at its timeout; the AI Gateway logs a failure once.
 */
@Injectable()
export class ModelGateway {
  readonly #logger = new Logger('ModelGateway');
  readonly #config: AppConfig['assistantModels'];
  readonly #killed: boolean;

  constructor(
    @Inject(APP_CONFIG) config: AppConfig,
    @Inject(MODEL_PROVIDER) private readonly provider: ModelProvider,
    @Inject(CONNECTIONS) private readonly connections: Connections,
  ) {
    this.#config = config.assistantModels;
    this.#killed = config.aiKillSwitch;
    if (this.#killed) {
      this.#logger.warn({ msg: 'ai.kill-switch.set', detail: 'every AI capability is off' });
    }
    if ((this.#config.testRoutes ?? []).length > 0) {
      this.#logger.warn({
        msg: 'ai.config.test-routes',
        routes: this.#config.testRoutes,
        detail:
          'test-only routes: no data-terms check and no residency region; synthetic data only (ADR-0058)',
      });
    }
    // A retired variable still set is ignored, not a boot failure: an AI setting never stops the
    // host from booting (R8). Only its name is logged.
    if (this.#config.removedVariables.length > 0) {
      this.#logger.warn({
        msg: 'ai.config.removed',
        variables: this.#config.removedVariables,
        detail:
          'removed in AI Gateway G4d1 and ignored: a task type uses the Market list in settings',
      });
    }
  }

  /**
   * Whether the route kind is a test-only route of this stack (`AI_TEST_ROUTES`, ADR-0058): its
   * rows skip the data-terms check and the Market's residency regions, never the key, the
   * retirement day or the evaluation gate. Always false in production (the variable is refused
   * there at boot).
   */
  testRoute(route: RouteKind): boolean {
    return (this.#config.testRoutes ?? []).some((kind) => kind === route);
  }

  /** `AI_KILL_SWITCH` is set: every Market answers not configured and nothing is called. */
  killSwitchSet(): boolean {
    return this.#killed;
  }

  /** Whether the Market has a key of any route (the admin screens show set or not). */
  keyConfigured(marketId: MarketId): boolean {
    return (Object.keys(ROUTE_CONNECTIONS) as RouteKind[]).some((route) =>
      this.routeKeyConfigured(marketId, route),
    );
  }

  /** Whether a call on the route can be sent now: no kill switch, and the Market holds its key. */
  callable(marketId: MarketId, route: RouteKind): boolean {
    return !this.#killed && this.#keyOf(marketId, route) !== null;
  }

  /** Whether the Market has the server key of a route. */
  routeKeyConfigured(marketId: MarketId, route: RouteKind): boolean {
    return this.#keyOf(marketId, route) !== null;
  }

  async complete(
    marketId: MarketId,
    row: RouteRow,
    request: ModelRequest,
    timeoutMs: number,
  ): Promise<ModelCall> {
    const apiKey = this.#keyOf(marketId, row.route);
    if (this.#killed || apiKey === null) return { ok: false, failure: 'not-configured' };
    const credentials = {
      apiKey,
      model: row.model,
      route: row.route,
      region: row.region,
      endpoint: row.endpoint ?? null,
    };
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    // The cut does not rely on the provider honouring the signal.
    const cut = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        abort.abort();
        reject(new Error('timeout'));
      }, timeoutMs);
    });
    try {
      const turn = await Promise.race([
        this.provider.call(credentials, request, abort.signal),
        cut,
      ]);
      return { ok: true, turn };
    } catch (error) {
      if (abort.signal.aborted) return { ok: false, failure: 'timeout' };
      const kind = error instanceof ModelProviderError ? error.kind : 'network';
      return {
        ok: false,
        // `route` (a key or model the route refuses) is an outage of that route: the next route
        // is tried (Mohammad, G3 review 1). Only a request the provider cannot take is `rejected`.
        failure:
          kind === 'rate-limited' ? 'rate-limited' : kind === 'client' ? 'rejected' : 'unavailable',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Whether an in-house route row serves its model version now, by the contract's health check
   * (G6d1): no model call, no request text, no budget. False under the kill switch, without the
   * Market's key, for a row of another route kind, on any failure or after `timeoutMs`. The key
   * stays here, as for a call.
   */
  async healthy(marketId: MarketId, row: RouteRow, timeoutMs: number): Promise<boolean> {
    if (row.route !== 'in-house-http' || this.provider.health === undefined) return false;
    const apiKey = this.#keyOf(marketId, row.route);
    if (this.#killed || apiKey === null) return false;
    const credentials = {
      apiKey,
      model: row.model,
      route: row.route,
      region: row.region,
      endpoint: row.endpoint ?? null,
    };
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const cut = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        abort.abort();
        resolve(false);
      }, timeoutMs);
    });
    try {
      return (await Promise.race([this.provider.health(credentials, abort.signal), cut])) === true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  #keyOf(marketId: MarketId, route: RouteKind): string | null {
    const state = this.connections.stateOf(marketId, ROUTE_CONNECTIONS[route]);
    return state.source === 'none' ? null : state.values.get('api-key');
  }
}
