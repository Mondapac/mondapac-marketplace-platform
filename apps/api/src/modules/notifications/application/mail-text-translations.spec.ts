import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryMailTexts } from '../../../../test/support/mail-text-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { isDeliveredWithoutInbox } from '../../../platform/events/event-delivery';
import type { SubscriberContext } from '../../../platform/events/event-subscriptions';
import {
  defaultEdit,
  defaultFingerprint,
  defaultMailTexts,
  type EditedMailText,
} from '../../../platform/mail/texts/edited-text';
import { TYPED_MAILS, type TypedMailId } from '../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { JobContext } from '../../../platform/scheduler/job-registry';
import type { MailTextInForce, PageTextSync } from '../../languages';
import type { MailTextChangeKind } from '../domain/mail-text';
import { followMailTextsJob } from '../presentation/jobs/follow-mail-texts.job';
import {
  MAIL_TEXT_SUBSCRIBERS,
  mailTextSubscriptions,
} from '../presentation/subscribers/mail-text.subscriptions';
import { FollowMailText } from './use-cases/follow-mail-text.use-case';

// The published texts are handed to their translations on both Market fixtures (email texts plan PR 1.3).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SHIPPED = 'notifications.order-shipped';
const TEXT = id<'MailText'>(1);
const write = { at: T0, by: id<'Account'>(0xad) };

const words = (mail: TypedMailId, texts: Readonly<Record<string, string>> = {}): EditedMailText => {
  const same = defaultEdit(TYPED_MAILS[mail]);
  return { ...same, texts: { ...same.texts, ...texts } };
};
const stored = (text: unknown, mailId: string = SHIPPED) => {
  const own = defaultMailTexts(mailId, null);
  return { text, baseFingerprint: own === null ? '0123456789ab' : defaultFingerprint(own) };
};

describe.each(['AU', 'ZZ'] as const)('the published texts in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  let texts: MemoryMailTexts;
  let sent: MailTextInForce[];
  let answer: PageTextSync;
  let follow: FollowMailText;

  beforeEach(() => {
    texts = new MemoryMailTexts();
    sent = [];
    answer = { ok: true };
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
    follow = new FollowMailText(gate, {
      unitOfWork: new FakeUnitOfWork(),
      texts,
      languages: {
        syncMailText: (_context, text) => {
          sent.push(text);
          return Promise.resolve(answer);
        },
      },
    });
  });

  /** One publish after another, as the publish flow writes them. */
  const publish = async (
    changes: readonly (readonly [MailTextChangeKind, unknown])[],
    { textId = TEXT, mailId = SHIPPED }: { textId?: Id<'MailText'>; mailId?: string } = {},
  ) => {
    if ((await texts.findById(market, textId)) === null) {
      await texts.create(market, { id: textId, mailId, stateId: null, draft: stored({}) }, write);
    }
    for (const [changeKind, text] of changes) {
      const row = (await texts.findById(market, textId))!;
      const published = text === null ? null : stored(text, mailId);
      await texts.setPublished(market, row, published, false, write);
      const { revision } = (await texts.findById(market, textId))!;
      const action = text === null ? 'reset' : 'published';
      await texts.addRevision(
        market,
        textId,
        { revision, action, text: published, changeKind, note: null },
        write,
      );
    }
  };
  const run = async (textId: Id<'MailText'> | null = TEXT) => {
    const result = await follow.execute(system, { textId });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };

  it('hands over every part that an admin may write, with the words in force', async () => {
    await publish([['meaning-changed', words(SHIPPED, { heading: 'It left today' })]]);
    expect(await run()).toEqual({ followed: 1, refused: [] });
    const editable = TYPED_MAILS[SHIPPED].parts.filter(({ lock }) => lock === null);
    expect(sent).toEqual([
      {
        mail: SHIPPED,
        revision: 1,
        sameMeaningSince: 1,
        inForce: true,
        parts: editable.map(({ id: part, text }) => ({
          id: part,
          english: part === 'heading' ? 'It left today' : text,
        })),
      },
    ]);
  });

  it.each<[string, readonly MailTextChangeKind[], number]>([
    ['small fixes alone', ['small-fix', 'small-fix'], 0],
    ['a last small fix', ['meaning-changed', 'meaning-changed', 'small-fix'], 2],
    ['a last change of the meaning', ['small-fix', 'meaning-changed'], 2],
    [
      'a long history of small fixes',
      ['small-fix', 'meaning-changed', ...Array.from({ length: 120 }, () => 'small-fix' as const)],
      2,
    ],
  ])('says since when the meaning is the same: %s', async (_name, kinds, since) => {
    await publish(kinds.map((kind, n) => [kind, words(SHIPPED, { heading: `Heading ${n}` })]));
    await run();
    expect(sent).toMatchObject([{ revision: kinds.length, sameMeaningSince: since }]);
  });

  it('sends no words for the default, nor for a text that does not fit the code', async () => {
    await publish([
      ['small-fix', words(SHIPPED)],
      ['meaning-changed', null],
    ]);
    await run();
    await publish([['small-fix', { texts: { nothing: 'x' }, removed: [], added: [] }]]);
    await run();
    expect(sent).toEqual([
      { mail: SHIPPED, revision: 2, sameMeaningSince: 2, inForce: true, parts: [] },
      { mail: SHIPPED, revision: 3, sameMeaningSince: 2, inForce: false, parts: [] },
    ]);
  });

  it('leaves alone a draft, a mail that is only sent in English, and an unknown text', async () => {
    await texts.create(
      market,
      { id: TEXT, mailId: SHIPPED, stateId: null, draft: stored({}) },
      write,
    );
    await run();
    const english = Object.keys(TYPED_MAILS).find((mail) => mail.startsWith('catalog.'))!;
    await publish([['small-fix', {}]], { textId: id(2), mailId: english });
    await publish([['small-fix', {}]], { textId: id(3), mailId: 'notifications.gone' });
    for (const n of [2, 3, 4]) expect(await run(id(n))).toEqual({ followed: 0, refused: [] });
    expect(sent).toEqual([]);
    // The hourly run ends what is left of the mail that is not in the code any more.
    expect(await run(null)).toEqual({ followed: 1, refused: [] });
    expect(sent).toMatchObject([{ mail: 'notifications.gone', inForce: false, parts: [] }]);
  });

  it('counts no small fix that was judged against the default of another release', async () => {
    await publish([['small-fix', words(SHIPPED, { heading: 'It left' })]]);
    const row = (await texts.findById(market, TEXT))!;
    const other = { ...row.published!, baseFingerprint: '0123456789ab' };
    await texts.setPublished(market, row, other, false, write);
    await texts.addRevision(
      market,
      TEXT,
      { revision: 2, action: 'published', text: other, changeKind: 'small-fix', note: null },
      write,
    );
    await run();
    expect(sent).toMatchObject([{ revision: 2, sameMeaningSince: 2 }]);
  });

  it('counts a reset as small only from a text that was written against the same default', async () => {
    await publish([
      ['meaning-changed', words(SHIPPED, { heading: 'It left' })],
      ['small-fix', null],
    ]);
    await run();
    const row = (await texts.findById(market, TEXT))!;
    const other = { text: words(SHIPPED), baseFingerprint: '0123456789ab' };
    await texts.addRevision(
      market,
      TEXT,
      { revision: 3, action: 'published', text: other, changeKind: 'small-fix', note: null },
      write,
    );
    await texts.setPublished(market, row, other, false, write);
    await publish([['small-fix', null]]);
    await run();
    expect(sent.map((each) => [each.revision, each.sameMeaningSince])).toEqual([
      [2, 1],
      [4, 4],
    ]);
  });

  it('counts an earlier reset as a changed meaning, for it does not say which default it was', async () => {
    await publish([
      ['meaning-changed', words(SHIPPED, { heading: 'It left' })],
      ['small-fix', null],
      ['small-fix', words(SHIPPED, { heading: 'It left!' })],
    ]);
    await run();
    expect(sent).toMatchObject([{ revision: 3, sameMeaningSince: 2 }]);
  });

  it('counts an earlier small fix against another default as a changed meaning', async () => {
    await publish([['small-fix', words(SHIPPED, { heading: 'It left' })]]);
    const [first] = await texts.revisions(market, TEXT, { before: null, limit: 1 });
    Object.assign(first!, { text: { ...first!.text, baseFingerprint: '0123456789ab' } });
    await publish([['small-fix', words(SHIPPED, { heading: 'It left!' })]]);
    await run();
    expect(sent).toMatchObject([{ revision: 2, sameMeaningSince: 1 }]);
  });

  it('is for the system alone', async () => {
    const admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
    expect(await follow.execute(admin, { textId: null })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });

  describe('through the subscriber and the job', () => {
    const none = { execute: () => Promise.reject(new Error('not of this spec')) } as never;
    const handle = async (action: string) => {
      const subscriber = MAIL_TEXT_SUBSCRIBERS.translations;
      const found = mailTextSubscriptions(none, none, follow).find(
        ({ name }) => name === subscriber,
      )!;
      const delivery = { eventId: id(1), subscriber, attempt: 1 } as EventDelivery;
      const payload = { revision: 1, action, changeKind: 'meaning-changed' };
      const event = { aggregateId: TEXT, payload } as never;
      await found.handle(event, delivery, system as unknown as SubscriberContext);
      return isDeliveredWithoutInbox(delivery);
    };
    const job = () => followMailTextsJob(follow);

    beforeEach(() => publish([['meaning-changed', words(SHIPPED, { heading: 'It left' })]]));

    it.each(['published', 'reset', 'all-reset'])('follows a text after "%s"', async (action) => {
      expect(await handle(action)).toBe(true);
      expect(sent).toHaveLength(1);
    });

    it('tries the event again when a newer worker has to judge it', async () => {
      answer = { ok: false, code: 'older-release' };
      await expect(handle('published')).rejects.toThrow('not followed yet, older-release');
    });

    it('catches up at the start of a worker, on every text, and fails when one was refused', async () => {
      expect(job().runAtStart).toBe(true);
      const ready = { textId: id<'MailText'>(2), mailId: 'notifications.order-ready' };
      await publish([['meaning-changed', words('notifications.order-ready')]], ready);
      await job().run(system as unknown as JobContext);
      expect(sent.map(({ mail }) => mail).sort()).toEqual([ready.mailId, SHIPPED]);
      answer = { ok: false, code: 'older-release' };
      await expect(job().run(system as unknown as JobContext)).rejects.toThrow(
        '2 texts were refused (older-release)',
      );
      expect(sent).toHaveLength(4);
    });
  });
});
