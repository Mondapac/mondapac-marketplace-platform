import { err, ok } from '@mondapac/shared-kernel';
import type { Clock, MarketContext, Result } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../unit-of-work/unit-of-work';
import type { KeyWrapper, WrappedKey } from './key-wrapper';
import { LOCAL_WRAPPING_KEY_ID, openLocalWrap } from './local-key-wrapper';
import type { StoredSubjectKey, SubjectKeyRewrapStore } from './subject-key-store';

/** A prepared database has a few dozen keys; more means it is not one, or no longer. */
export const ADOPTION_MAX_KEYS = 1000;

export type SubjectKeyAdoptionRefusal =
  /** This process itself uses the local stand-in: there is no server key to change to. */
  | 'subject-keys.server-key-required'
  | 'subject-keys.too-many'
  /** A key is wrapped by a third key, of another server: this database is not a prepared one. */
  | 'subject-keys.wrapped-by-another-key'
  /** The server's key wrapped some keys already: the server was used before the takeover. */
  | 'subject-keys.already-in-use'
  /** A row changed between the reading and the writing: nothing was written, run it again. */
  | 'subject-keys.changed-meanwhile';

export interface SubjectKeyAdoptionResult {
  /** The keys now wrapped by the server's key that the stand-in had wrapped. */
  readonly adopted: number;
  /** The keys the server's key had wrapped already. */
  readonly already: number;
}

/**
 * Takes a database that was built and checked on a computer over to a server (ADR-0083). There the
 * local stand-in wrapped the data keys; here each is opened and wrapped again by the server's own key
 * (AWS KMS). The data keys stay the same, so everything sealed with them stays readable, and so does
 * the copy the database came from: whoever holds that copy can read it (runbook, "A prepared
 * database").
 *
 * All or nothing: every new form is opened again and compared before the first row is written, and
 * all rows are written in one unit. A second run finds nothing to do.
 */
export class SubjectKeyAdoption {
  constructor(
    private readonly store: SubjectKeyRewrapStore,
    private readonly wrapper: KeyWrapper,
    private readonly unitOfWork: UnitOfWork,
    private readonly clock: Clock,
    /** The id of the server's own key, or null when this process uses the local stand-in. */
    private readonly serverKeyId: string | null,
  ) {}

  async execute(
    market: MarketContext,
  ): Promise<Result<SubjectKeyAdoptionResult, SubjectKeyAdoptionRefusal>> {
    if (this.serverKeyId === null) return err('subject-keys.server-key-required');
    const live = await this.store.live(market, ADOPTION_MAX_KEYS + 1);
    if (live.length > ADOPTION_MAX_KEYS) return err('subject-keys.too-many');
    const local = live.filter((key) => key.wrappingKeyId === LOCAL_WRAPPING_KEY_ID);
    const rest = live.filter((key) => key.wrappingKeyId !== LOCAL_WRAPPING_KEY_ID);

    if (rest.some((key) => key.wrappingKeyId !== this.serverKeyId)) {
      return err('subject-keys.wrapped-by-another-key');
    }
    if (local.length === 0) return ok({ adopted: 0, already: rest.length });
    if (rest.length > 0) return err('subject-keys.already-in-use');

    const next: { from: StoredSubjectKey; to: WrappedKey }[] = [];
    for (const from of local) next.push({ from, to: await this.wrapAgain(market, from) });

    const at = this.clock.now();
    return this.unitOfWork.run(market, async () => {
      for (const { from, to } of next) {
        if (!(await this.store.rewrap(market, from, to, at))) {
          return err('subject-keys.changed-meanwhile' as const);
        }
      }
      return ok({ adopted: next.length, already: 0 });
    });
  }

  /** The data key of one row under the server's key, proven to open to the same key. */
  private async wrapAgain(market: MarketContext, from: StoredSubjectKey): Promise<WrappedKey> {
    const binding = {
      marketId: market.marketId,
      subjectId: from.subjectId,
      keyVersion: from.keyVersion,
    };
    const dataKey = openLocalWrap(binding, {
      wrappedKey: from.wrappedKey ?? '',
      wrappingKeyId: from.wrappingKeyId,
    });
    let back: Uint8Array | undefined;
    try {
      const to = await this.wrapper.wrap(binding, dataKey);
      back = await this.wrapper.unwrap(binding, to);
      if (to.wrappingKeyId !== this.serverKeyId) throw new Error('Wrapped by an unexpected key');
      if (!Buffer.from(back).equals(dataKey)) throw new Error('The new wrap opens to another key');
      return to;
    } finally {
      dataKey.fill(0);
      back?.fill(0);
    }
  }
}
