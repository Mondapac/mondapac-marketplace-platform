import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { FixedTextFlags } from '../../languages';
import type { StartingNameFlags } from '../application/ports/starting-name-flags';

/** How often a flag that met another change at the same moment is tried. */
const TURNS = 3;

/** {@link StartingNameFlags} over the flags of the `languages` module. */
export class LanguagesStartingNameFlags implements StartingNameFlags {
  readonly #logger = new Logger('LanguagesStartingNameFlags');

  constructor(private readonly flags: FixedTextFlags) {}

  async flag(context: CallContext, language: string, refs: readonly string[]): Promise<void> {
    const about = {
      msg: 'catalog.starting-names.not-flagged',
      language,
      names: refs.length,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    };
    try {
      for (let turn = 1; ; turn += 1) {
        const answer = await this.flags.flag(context, language, refs);
        if (answer.ok) {
          if (answer.unknown.length > 0) {
            this.#logger.warn({ ...about, names: answer.unknown.length, reason: 'unknown' });
          }
          return;
        }
        if (answer.code !== 'languages.conflict' || turn === TURNS) {
          this.#logger.warn({ ...about, reason: answer.code });
          return;
        }
      }
    } catch (error) {
      this.#logger.warn({ ...about, reason: error instanceof Error ? error.name : 'unknown' });
    }
  }
}
