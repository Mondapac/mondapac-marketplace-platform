import { ROUTE_KINDS, type RouteKind } from '../catalogue/route-catalogue';

/**
 * The recorded real-model evaluation passes (ADR-0019 decision 9; docs/design/domain/platform-ai.md
 * section 6, "Evaluation gate"). A pass is bound to the capability, the provider, the model family
 * and the capability's prompt version; the router skips a model without a pass for the capability's
 * current prompt version, as primary and as fallback. A pass of a family holds on each of its
 * routes, because the route serves the same model (owner decision Q1), with one limit (ADR-0058
 * decision 4): the pass records the route it was measured on, and a pass measured on a route whose
 * row has no recorded contract check counts only on a stack where that route is test-only. So a
 * pass measured on Anthropic's API outside production never opens a route in production; the
 * evaluation is run again on a checked route first.
 *
 * The passes live in `results.ts` beside this file, checked in: a pass is added only by PR, with the
 * evaluation report it rests on. A panel evaluation run (G4) yields a candidate only.
 */
export interface EvaluationPass {
  readonly capability: string;
  readonly provider: string;
  readonly family: string;
  readonly promptVersion: string;
  /** The route the run called (ADR-0058 decision 4). */
  readonly measuredOn: RouteKind;
  /** The day of the run, `YYYY-MM-DD`. */
  readonly passedOn: string;
  /** The run and its report (for example the Actions run of `assistant-eval.yml`). */
  readonly reference: string;
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The passes, validated once at load; the router asks only {@link EvaluationResults.measuredOn}. */
export class EvaluationResults {
  readonly #passes: ReadonlyMap<string, readonly RouteKind[]>;

  constructor(passes: readonly EvaluationPass[]) {
    const keys = new Map<string, RouteKind[]>();
    for (const pass of passes) {
      if (!DAY.test(pass.passedOn) || pass.reference.trim() === '') {
        throw new Error(
          `AI evaluation results: ${pass.capability} ${pass.family} needs a day and a reference`,
        );
      }
      if (!(ROUTE_KINDS as readonly string[]).includes(pass.measuredOn)) {
        throw new Error(
          `AI evaluation results: ${pass.capability} ${pass.family} needs the route it was measured on`,
        );
      }
      const key = keyOf(pass.capability, pass.provider, pass.family, pass.promptVersion);
      const routes = keys.get(key) ?? [];
      if (!routes.includes(pass.measuredOn)) routes.push(pass.measuredOn);
      keys.set(key, routes);
    }
    this.#passes = keys;
  }

  /**
   * The routes a pass for the capability, provider, family and prompt version was measured on;
   * empty without a pass. The router decides which of them count (ADR-0058 decision 4).
   */
  measuredOn(
    capability: string,
    provider: string,
    family: string,
    promptVersion: string,
  ): readonly RouteKind[] {
    return this.#passes.get(keyOf(capability, provider, family, promptVersion)) ?? [];
  }
}

const keyOf = (capability: string, provider: string, family: string, promptVersion: string) =>
  JSON.stringify([capability, provider, family, promptVersion]);

/** Nest token of the {@link EvaluationResults}; tests bind their own passes. */
export const AI_EVALUATION_RESULTS = Symbol('AI_EVALUATION_RESULTS');
