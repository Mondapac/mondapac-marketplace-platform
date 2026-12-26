import { Logger } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { NestedUnitOfWorkError } from '../../unit-of-work/errors';
import type { MailTexts } from './mail-parts';
import type { MailWithPartsId } from './mail-registry';
import {
  checkEditedText,
  defaultFingerprint,
  defaultMailTexts,
  type CheckedMailText,
  type MailTextProblem,
} from './edited-text';

// The texts an admin put in force, for the code that composes a mail (email texts plan PR 0.2,
// ADR-0075). `platform/mail` imports no module: `notifications` keeps the texts and implements the
// store; `MailModule.register` binds it, as it does for the company details of the footer.

/** One published text as the store holds it. */
export interface PublishedMailText {
  readonly mailId: string;
  /** Null for a mail without states. */
  readonly stateId: string | null;
  /** Checked at every read: it may be older than the code. */
  readonly text: unknown;
  /** {@link defaultFingerprint} of the default it was written against. */
  readonly baseFingerprint: string;
}

export interface MailTextStore {
  /** Every published text of the Market. Throws when they cannot be read. */
  published(market: MarketContext): Promise<readonly PublishedMailText[]>;
}

/** Bound by `notifications`; only `MailModule` reads it. */
export const MAIL_TEXT_STORE = Symbol('MAIL_TEXT_STORE');

/** The edited texts of one Market, read once for one mail. */
export interface EditedMailTexts {
  /**
   * The whole mail with the edited words, or null: send the default of the code. `stateId` is null for
   * a mail without states.
   */
  of(mailId: MailWithPartsId, stateId: string | null): MailTexts | null;
}

export const NO_EDITED_TEXTS: EditedMailTexts = { of: () => null };

export interface MailTextsReader {
  /**
   * Never throws: a text that cannot be read in time or does not fit only ever means the default. Call
   * it outside a unit of work, as the send itself: inside one a read is refused, so the edit is used
   * only when it happens to be remembered. The security mails of admins never ask.
   */
  inForce(market: MarketContext): Promise<EditedMailTexts>;
}

/** Nest token of the {@link MailTextsReader}, exported by the global `MailModule`. */
export const MAIL_TEXTS = Symbol('MAIL_TEXTS');

/** Why an edited mail is on the "Needs attention" list. */
export type MailTextAttention =
  /** It does not fit the mail as the code has it: the default is sent. */
  | { readonly reason: 'misfit'; readonly problems: readonly MailTextProblem[] }
  /** It is sent, but the default it was written against has changed since. */
  | { readonly reason: 'default-changed' };

/** Worked out from the text and the code at every read, so nothing has to be stored for it. */
export function mailTextAttention(published: PublishedMailText): MailTextAttention | null {
  const checked = checkEditedText(published.mailId, published.stateId, published.text);
  if (!checked.fits) return { reason: 'misfit', problems: checked.problems };
  const own = defaultMailTexts(published.mailId, published.stateId)!;
  return defaultFingerprint(own) === published.baseFingerprint
    ? null
    : { reason: 'default-changed' };
}

const keyOf = (mailId: string, stateId: string | null): string => `${mailId}/${stateId ?? ''}`;

const logger = new Logger('MailTexts');

export interface MailTextsTiming {
  /** How long a Market's texts are remembered, counted from the start of the read. */
  readonly rememberMs: number;
  /** How long a mail waits for a read. */
  readonly deadlineMs: number;
  /** How long after a failed or late read the default is sent without asking again. */
  readonly retryAfterMs: number;
}

/** The log names this many misfits at most. */
const LOGGED_MISFITS = 20;

/** A stored text, whatever it holds: one that breaks the check never takes the others with it. */
function checkedOf({ mailId, stateId, text }: PublishedMailText): CheckedMailText {
  try {
    return checkEditedText(mailId, stateId, text);
  } catch {
    return { fits: false, problems: [{ code: 'text.unreadable' }] };
  }
}

/**
 * The {@link MailTextsReader} on a store. A Market's texts are remembered for a short while, so a bulk
 * send reads them once, and mails that ask at the same time share one read. The log holds ids and
 * codes, never a text.
 */
export function mailTextsReader(
  store: MailTextStore,
  { rememberMs, deadlineMs, retryAfterMs }: MailTextsTiming,
  now: () => number,
): MailTextsReader {
  interface Kept {
    /** The number of the read it came from: an older read never replaces a newer one. */
    readonly read: number;
    readonly until: number;
    readonly value: EditedMailTexts;
  }
  const kept = new Map<string, Kept>();
  const running = new Map<string, Promise<EditedMailTexts>>();
  // A misfit is logged when it appears, not at every read.
  const reported = new Map<string, string>();
  let reads = 0;

  const keep = (marketId: string, next: Kept): void => {
    if ((kept.get(marketId)?.read ?? 0) <= next.read) kept.set(marketId, next);
  };

  const load = async (market: MarketContext): Promise<EditedMailTexts> => {
    const { marketId } = market;
    const fitting = new Map<string, MailTexts>();
    const misfits: { mail: string; state: string | null; problems: string[] }[] = [];
    for (const row of await store.published(market)) {
      const checked = checkedOf(row);
      if (checked.fits) fitting.set(keyOf(row.mailId, row.stateId), checked.texts);
      else {
        const problems = [...new Set(checked.problems.map(({ code }) => code))];
        misfits.push({ mail: row.mailId, state: row.stateId, problems });
      }
    }
    const signature = JSON.stringify(misfits);
    if (misfits.length > 0 && reported.get(marketId) !== signature) {
      logger.warn({
        msg: 'mail.texts.misfit',
        marketId,
        count: misfits.length,
        misfits: misfits.slice(0, LOGGED_MISFITS),
      });
    }
    reported.set(marketId, signature);
    return { of: (mailId, stateId) => fitting.get(keyOf(mailId, stateId)) ?? null };
  };

  const read = async (market: MarketContext): Promise<EditedMailTexts> => {
    const { marketId } = market;
    const number = (reads += 1);
    const until = now() + rememberMs;
    let timer: NodeJS.Timeout | undefined;
    try {
      const loading = load(market).then((value) => {
        // Also when it is late: the next mail has it.
        keep(marketId, { read: number, until, value });
        return value;
      });
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new MailTextsLateError()), deadlineMs);
      });
      return await Promise.race([loading, late]);
    } catch (error) {
      logger.warn({
        msg: 'mail.texts.read-failed',
        marketId,
        error: error instanceof Error ? error.name : 'unknown',
      });
      // A caller inside a unit of work is wrong; the store is not, so the next mail asks again.
      if (!(error instanceof NestedUnitOfWorkError)) {
        keep(marketId, { read: number, until: now() + retryAfterMs, value: NO_EDITED_TEXTS });
      }
      return NO_EDITED_TEXTS;
    } finally {
      clearTimeout(timer);
      running.delete(marketId);
    }
  };

  return {
    inForce(market) {
      const { marketId } = market;
      const hit = kept.get(marketId);
      if (hit !== undefined && now() < hit.until) return Promise.resolve(hit.value);
      const shared = running.get(marketId);
      if (shared !== undefined) return shared;
      const started = read(market);
      running.set(marketId, started);
      return started;
    },
  };
}

class MailTextsLateError extends Error {
  override readonly name = 'MailTextsLateError';
}
