import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  seedBlockedWords,
  type SeedBlockedWordsDependencies,
  type SeededBlockedWords,
} from '../blocked-words-list';

/**
 * `settings.seed-blocked-words` (unified blocked words, phase 2): for the Market's system actor of
 * the seed job. Adds the starter categories the Market lacks and, once, the Market file's starter
 * words (source `base`), each audited by its row id. Safe to run twice and concurrently.
 */
export class SeedBlockedWords extends UseCase<Record<string, never>, SeededBlockedWords, never> {
  static override readonly access: AccessDeclaration = {
    name: 'settings.seed-blocked-words',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SeedBlockedWordsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<SeededBlockedWords, never>> {
    return seedBlockedWords(this.deps, context);
  }
}
