import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { removeUnusedLetter, type AdviserDependencies } from '../adviser-answer-flow';
import type { AdviserLetter } from '../ports/adviser-answers';

/** Letters one run looks at of each kind; the next run takes the rest. */
export const PURGE_ADVISER_LETTERS_BATCH = 100;
/** A letter that no answer took is removed after this. */
export const UNUSED_LETTER_HOURS = 24;

export interface PurgedLetters {
  readonly unused: number;
  readonly expired: number;
  readonly failed: number;
}

/**
 * `tax.purge-adviser-letters` (ADR-0073 decision 10.4), system actor, one Market per run: removes
 * letters that no answer took within a day, and the content of letters whose every answer ended longer
 * ago than the Market's retention period. The row of the last kind stays with the time it was emptied. A
 * Market without a retention period keeps its letters. The row and the letter's key go first, in one
 * unit, so an object a failure leaves behind can never be read. One letter never stops the others.
 */
export class PurgeAdviserLetters extends UseCase<void, PurgedLetters> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.purge-adviser-letters',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeAdviserLetters');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdviserDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext): Promise<Result<PurgedLetters, never>> {
    const { market } = context;
    const { unitOfWork, letters, letterVault, adviserPolicy, clock } = this.deps;
    const now = clock.now();
    const days = adviserPolicy.letterRetentionDays(market);
    const found = await unitOfWork.run<
      { readonly unused: readonly AdviserLetter[]; readonly expired: readonly AdviserLetter[] },
      never
    >(
      market,
      async () =>
        ok({
          unused: await letters.unusedBefore(
            market,
            now.subtract({ hours: UNUSED_LETTER_HOURS }),
            PURGE_ADVISER_LETTERS_BATCH,
          ),
          expired:
            days === null
              ? []
              : await letters.endedBefore(
                  market,
                  now.subtract({ hours: 24 * days }),
                  PURGE_ADVISER_LETTERS_BATCH,
                ),
        }),
      { readOnly: true },
    );
    // The unit refuses nothing; a fault throws and the run is tried again.
    if (!found.ok) return found;

    let failed = 0;
    const each = async (
      list: readonly AdviserLetter[],
      forget: (letter: AdviserLetter) => Promise<boolean>,
    ): Promise<number> => {
      let done = 0;
      for (const letter of list) {
        try {
          if (!(await forget(letter))) continue;
          done += 1;
          await letterVault.discard(letter.objectKey);
        } catch (error) {
          failed += 1;
          this.#logger.error({
            msg: 'tax.purge-adviser-letters.letter-failed',
            error: error instanceof Error ? error.name : 'unknown',
            letterId: letter.id,
            marketId: market.marketId,
            correlationId: context.correlationId,
          });
        }
      }
      return done;
    };
    const unused = await each(found.value.unused, ({ id }) =>
      removeUnusedLetter(this.deps, context, id),
    );
    const expired = await each(found.value.expired, async ({ id }) => {
      const purged = await unitOfWork.run<boolean, never>(market, async () => {
        if (!(await letters.markPurged(market, id, now))) return ok(false);
        await letterVault.forget(market, id);
        return ok(true);
      });
      return purged.ok && purged.value;
    });
    return ok({ unused, expired, failed });
  }
}
