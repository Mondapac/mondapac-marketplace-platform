import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  seedStartingLanguages,
  type SeedLanguagesDependencies,
  type SeedLanguagesFailure,
  type SeedLanguagesReport,
} from '../seed-languages-flow';

export type { SeedLanguagesReport } from '../seed-languages-flow';

/** A run stops between two units after this time; the next one goes on where it stopped. */
export const SEED_RUN_MS = 8 * 60_000;

/** `languages.seed-starting-languages`: the languages a Market starts with, by the owner's order (`config/language-seed`): loads the texts that come with the release where the language has none, through the checks of a save, and publishes each language once per surface through its gate. What a person wrote, approved, published, turned off or removed stays. Rule `system` (worker job). */
export class SeedStartingLanguages extends UseCase<
  Record<string, never>,
  SeedLanguagesReport,
  SeedLanguagesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'languages.seed-starting-languages',
    rule: { kind: 'system' },
  };

  /** The Markets whose code texts this process has been through: only pages bring new keys there. */
  readonly #settled = new Set<string>();

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeedLanguagesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SeedLanguagesReport, SeedLanguagesFailure>> {
    const { marketId } = context.market;
    const result = await seedStartingLanguages(this.deps, context, {
      settled: this.#settled.has(marketId),
      until: this.deps.clock.now().epochMilliseconds + SEED_RUN_MS,
    });
    if (result.ok && result.value.outcome === 'done') this.#settled.add(marketId);
    return result;
  }
}
