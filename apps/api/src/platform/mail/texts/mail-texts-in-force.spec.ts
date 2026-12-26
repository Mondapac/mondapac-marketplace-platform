import { Logger } from '@nestjs/common';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { NestedUnitOfWorkError } from '../../unit-of-work/errors';
import { defaultFingerprint } from './edited-text';
import {
  mailTextAttention,
  mailTextsReader,
  type MailTextStore,
  type PublishedMailText,
} from './mail-texts-in-force';
import { TYPED_MAILS, type TypedMailId } from './mail-registry';

const TTL = 15_000;
const RETRY = 2_000;
const TIMING = { rememberMs: TTL, deadlineMs: 20, retryAfterMs: RETRY };
const FIRST = 'notifications.cart-reminder-first';
const SECOND = 'notifications.cart-reminder-second';

function published(mail: TypedMailId, subject: string): PublishedMailText {
  const texts: Record<string, string> = {};
  for (const { id, lock, text } of TYPED_MAILS[mail].parts) if (lock === null) texts[id] = text;
  return {
    mailId: mail,
    stateId: null,
    text: { texts: { ...texts, subject }, removed: [], added: [] },
    baseFingerprint: defaultFingerprint(TYPED_MAILS[mail]),
  };
}

describe.each(['AU', 'ZZ'])('the edited mail texts in force in Market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  let rows: PublishedMailText[];
  let reads: string[];
  let failure: Error | null;
  let time: number;
  let warn: jest.SpyInstance;
  /** Reads that wait until the test lets them answer. */
  let held: ((rows: readonly PublishedMailText[]) => void)[] | null;
  const store: MailTextStore = {
    published: ({ marketId }) => {
      reads.push(marketId);
      if (held !== null) return new Promise((answer) => held!.push(answer));
      if (failure !== null) return Promise.reject(failure);
      return Promise.resolve(marketId === market.marketId ? rows : []);
    },
  };
  const reader = () => mailTextsReader(store, TIMING, () => time);
  const subjectOf = async (from: ReturnType<typeof reader>, mail: TypedMailId = FIRST) =>
    (await from.inForce(market)).of(mail, null)?.parts[0]?.text ?? null;

  beforeEach(() => {
    rows = [published(FIRST, 'Ours')];
    reads = [];
    failure = null;
    held = null;
    time = 0;
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  it('answers the edited mail, and null for one on its default and for another Market', async () => {
    const texts = reader();
    expect(await subjectOf(texts)).toBe('Ours');
    expect(await subjectOf(texts, SECOND)).toBeNull();
    expect((await texts.inForce(other)).of(FIRST, null)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads a Market once in a while, and a change is in force after that', async () => {
    const texts = reader();
    await subjectOf(texts);
    rows = [published(FIRST, 'Newer')];
    time = TTL - 1;
    expect(await subjectOf(texts)).toBe('Ours');
    expect(reads).toHaveLength(1);
    time = TTL;
    expect(await subjectOf(texts)).toBe('Newer');
    rows = [];
    time = 2 * TTL;
    expect(await subjectOf(texts)).toBeNull();
  });

  it('sends the default when the store fails, and asks it again after a moment', async () => {
    failure = new Error('secret words of a query');
    const texts = reader();
    expect(await subjectOf(texts)).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).toContain('mail.texts.read-failed');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret words');
    failure = null;
    // A bulk send does not wait for a broken store at every mail.
    expect(await subjectOf(texts)).toBeNull();
    expect(reads).toHaveLength(1);
    time = RETRY;
    expect(await subjectOf(texts)).toBe('Ours');
  });

  it('does not let a caller inside a unit of work take the edits from the next mail', async () => {
    failure = new NestedUnitOfWorkError();
    const texts = reader();
    expect(await subjectOf(texts)).toBeNull();
    failure = null;
    expect(await subjectOf(texts)).toBe('Ours');
  });

  it('shares one read between mails that ask at the same time', async () => {
    const texts = reader();
    expect(await Promise.all([subjectOf(texts), subjectOf(texts), subjectOf(texts)])).toEqual([
      'Ours',
      'Ours',
      'Ours',
    ]);
    expect(reads).toHaveLength(1);
  });

  it('does not wait for a slow store, and never puts an older read over a newer one', async () => {
    held = [];
    const texts = reader();
    expect(await subjectOf(texts)).toBeNull();
    expect(JSON.stringify(warn.mock.calls)).toContain('MailTextsLateError');
    time = RETRY;
    const second = subjectOf(texts);
    held[1]!([published(FIRST, 'Newer')]);
    expect(await second).toBe('Newer');
    held[0]!([published(FIRST, 'Older')]);
    await new Promise(setImmediate);
    expect(await subjectOf(texts)).toBe('Newer');
    // Remembered from the start of its read.
    time = RETRY + TTL - 1;
    expect(await subjectOf(texts)).toBe('Newer');
    expect(reads).toHaveLength(2);
  });

  it('keeps the other edits when the check of one breaks', async () => {
    const texts = Object.defineProperty({}, 'texts', {
      enumerable: true,
      get: () => {
        throw new Error('secret');
      },
    });
    rows.push({ ...published(SECOND, 'x'), text: texts });
    expect(await subjectOf(reader())).toBe('Ours');
    expect(JSON.stringify(warn.mock.calls)).not.toContain('secret');
  });

  it('sends the whole default for a text that does not fit, and leaves the others alone', async () => {
    const broken = published(SECOND, 'Private words {gone}');
    rows.push(broken);
    const texts = reader();
    expect(await subjectOf(texts, SECOND)).toBeNull();
    expect(await subjectOf(texts)).toBe('Ours');
    time = TTL;
    await subjectOf(texts);
    // Logged once, by id and code, never with the words.
    expect(warn.mock.calls).toEqual([
      [
        {
          msg: 'mail.texts.misfit',
          marketId: market.marketId,
          count: 1,
          misfits: [{ mail: SECOND, state: null, problems: ['part.slots'] }],
        },
      ],
    ]);
  });

  it('says what needs attention: a text that does not fit, and a default that changed', () => {
    expect(mailTextAttention(rows[0]!)).toBeNull();
    expect(mailTextAttention(published(FIRST, ''))).toEqual({
      reason: 'misfit',
      problems: [{ code: 'part.blank', part: 'subject' }],
    });
    expect(mailTextAttention({ ...rows[0]!, baseFingerprint: '0'.repeat(64) })).toEqual({
      reason: 'default-changed',
    });
  });
});
