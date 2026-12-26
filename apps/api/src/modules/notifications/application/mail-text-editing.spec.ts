import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { movedPlaces } from './mail-text-words';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../test/support/change-trail-fakes';
import { MemoryMailTexts } from '../../../../test/support/mail-text-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingModuleOutbox } from '../../../../test/support/recording-module-outbox';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { AppliedChange } from '../../../platform/change-review/change-review';
import { defaultEdit, type EditedMailText } from '../../../platform/mail/texts/edited-text';
import {
  mailDefinition,
  MAILS,
  TYPED_MAILS,
  type RegisteredMailId,
  type TypedMailId,
} from '../../../platform/mail/texts/mail-registry';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { NOTIFICATIONS_EVENTS } from '../domain/events';
import { MAX_NOTE_LENGTH, PUBLISHES_PER_HOUR } from '../domain/mail-text';
import { ConfigNotificationsPolicy } from '../infrastructure/config-notifications-policy';
import type { DraftSource } from './mail-text-draft-flow';
import type { MailTextDependencies } from './mail-text-editing';
import { reviewValues } from './mail-text-publish-flow';
import { HISTORY_PAGE, readMailTextSummaries } from './mail-text-read-flow';
import { MailTextReverter } from './mail-text-reverter';
import { DiscardMailTextDraft } from './use-cases/discard-mail-text-draft.use-case';
import { ListMailTexts } from './use-cases/list-mail-texts.use-case';
import { PublishMailText } from './use-cases/publish-mail-text.use-case';
import { ReturnMailTexts } from './use-cases/return-mail-texts.use-case';
import { SaveMailTextDraft } from './use-cases/save-mail-text-draft.use-case';
import { FindMailText } from './use-cases/find-mail-text.use-case';
import { ViewMailTextHistory } from './use-cases/view-mail-text-history.use-case';
import { ViewMailText } from './use-cases/view-mail-text.use-case';

// The editing of the emails' texts on both Market fixtures (email texts plan PR 1.1): a draft changes
// nothing that is sent; a publish needs a code for these very words, passes the checks and is told, counted
// and reviewed; the emergency return takes everything back.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SHIPPED = 'notifications.order-shipped';
const CART = 'notifications.cart-reminder-first';
const PUBLISH = 'notifications.mail-text.publish';
const RETURN = 'notifications.mail-text.return-all';

const words = (mail: TypedMailId, texts: Record<string, string> = {}): EditedMailText => {
  const same = defaultEdit(TYPED_MAILS[mail]);
  return { ...same, texts: { ...same.texts, ...texts } };
};

it('is off in every Market until its configuration says otherwise', () => {
  const policy = new ConfigNotificationsPolicy(markets);
  for (const code of ['AU', 'ZZ']) {
    expect(policy.isMailTextEditingOn(testMarketContext(code, 'default'))).toBe(false);
  }
});

describe.each(['AU', 'ZZ'] as const)('the texts of the emails in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const by = (n = 0xad, population: 'admin' | 'customer' = 'admin', where = market) =>
    testCallContext(
      where,
      testAuthenticatedActor(where, {
        population,
        accountId: id<'Account'>(n),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  const admin = by();

  let clock: FixedClock;
  let texts: MemoryMailTexts;
  let audit: InMemoryAuditTrail;
  let stepUp: FakeStepUp;
  let outbox: RecordingModuleOutbox;
  let reviews: AppliedChange[];
  let review: () => unknown;
  let isOn: boolean;
  let counted: string[];
  let allowed: (keys: string) => boolean;
  let deps: MailTextDependencies;
  let gate: ReturnType<typeof createUseCaseGate>;

  beforeEach(() => {
    clock = new FixedClock(T0);
    texts = new MemoryMailTexts();
    audit = new InMemoryAuditTrail(clock);
    stepUp = new FakeStepUp();
    outbox = new RecordingModuleOutbox(NOTIFICATIONS_EVENTS);
    reviews = [];
    review = () => ok(null);
    isOn = true;
    counted = [];
    allowed = () => true;
    let next = 0x1000;
    const actors = new FakeChangeActors();
    actors.labels.set(id(0xad), { displayName: 'Ada', kind: 'member' } as never);
    const unitOfWork = new FakeUnitOfWork();
    const authorisation = {
      check: (_context: unknown, declaration: unknown) =>
        Promise.resolve({
          ...(allowed(JSON.stringify(declaration))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } }),
        }),
    };
    const policy = new ConfigNotificationsPolicy(markets);
    jest.spyOn(policy, 'isMailTextEditingOn').mockImplementation(() => isOn);
    gate = createUseCaseGate(markets, authorisation as never);
    deps = {
      unitOfWork,
      texts,
      ids: { next: () => id(next++) },
      outbox,
      stepUp,
      actors,
      audit,
      trail: changeTrailOf(unitOfWork, audit, actors),
      review: {
        openReview: (_context: unknown, change: AppliedChange) => {
          reviews.push(change);
          return Promise.resolve(review());
        },
      },
      authorisation,
      languages: {
        mailLanguageCount: (_context: unknown, mail: string) => {
          counted.push(mail);
          return Promise.resolve(2);
        },
        outdatedMailKeys: () => Promise.resolve(new Map()),
      },
      policy,
      clock,
    } as unknown as MailTextDependencies;
  });

  const save = (
    source: DraftSource,
    expectedVersion: unknown,
    mailId: unknown = SHIPPED,
    context: CallContext = admin,
    stateId: unknown = null,
  ) =>
    new SaveMailTextDraft(gate, deps).execute(context, {
      mailId,
      stateId,
      expectedVersion,
      source,
    });
  const write = (heading: string, version: number, mail: TypedMailId = SHIPPED, context = admin) =>
    save({ from: 'written', text: words(mail, { heading }) }, version, mail, context);
  const publish = (
    expectedVersion: unknown,
    change: Readonly<Record<string, unknown>> = {},
    context = admin,
  ) =>
    new PublishMailText(gate, deps).execute(context, {
      mailId: SHIPPED,
      stateId: null,
      expectedVersion,
      changeKind: 'meaning-changed',
      note: null,
      ...change,
    });
  const view = async (mailId: unknown = SHIPPED, context = admin) => {
    const result = await new ViewMailText(gate, deps).execute(context, { mailId, stateId: null });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const history = async (before: unknown = null) => {
    const result = await new ViewMailTextHistory(gate, deps).execute(admin, {
      mailId: SHIPPED,
      stateId: null,
      before,
    });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const returnAll = (context = admin) => new ReturnMailTexts(gate, deps).execute(context, {});
  const codeOf = (result: { ok: boolean; error?: { code: string } }) =>
    result.ok ? 'ok' : result.error!.code;

  it('says in how many languages a mail has a translation, and nothing for an English mail', async () => {
    expect(await view()).toMatchObject({ translationLanguages: 2 });
    const english = Object.keys(TYPED_MAILS).find((mail) => mail.startsWith('catalog.'));
    expect(await view(english)).toMatchObject({ translationLanguages: 0 });
    expect(counted).toEqual([SHIPPED]);
  });

  describe('drafts', () => {
    it('saves any words and says what is wrong, without a change of what is sent', async () => {
      const saved = await write('See evil.com', 0);
      expect(saved).toMatchObject({
        value: { version: 1, problems: [{ code: 'content.address', part: 'heading' }] },
      });
      expect(await view()).toMatchObject({
        version: 1,
        revision: 0,
        published: null,
        draft: { isBaseChanged: false, text: { texts: { heading: 'See evil.com' } } },
        lastChanged: { byDisplayName: 'Ada' },
      });
      expect(outbox.events).toEqual([]);
      // The audit log never holds a word of a text.
      expect(JSON.stringify(audit.entries)).not.toContain('evil');
      // Another Market has a text of its own.
      expect(await texts.all(other)).toEqual([]);
    });

    it('refuses an old version and says who won, also when both write at the same time', async () => {
      await write('One', 0);
      expect(await write('Two', 0)).toMatchObject({
        error: { code: 'notifications.conflict', lastChanged: { byDisplayName: 'Ada' } },
      });
      texts.losesRace = true;
      expect(codeOf(await write('Two', 1))).toBe('notifications.conflict');
      expect((await view()).draft!.text.texts.heading).toBe('One');
    });

    it('refuses a mail nobody edits, one it does not know and malformed input', async () => {
      const text = { from: 'written', text: words(SHIPPED) } as const;
      const named = async (mailId: unknown, stateId: unknown = null) =>
        codeOf(await save(text, 0, mailId, admin, stateId));
      expect(await named('identity.mail.reset-password.admin')).toBe(
        'notifications.mail-text-not-editable',
      );
      expect(await named('certification.decision.revoked')).toBe(
        'notifications.mail-text-not-editable',
      );
      expect(await named('notifications.mail-text-changed')).toBe(
        'notifications.mail-text-not-editable',
      );
      for (const mail of ['notifications.gone', 'toString', '', 7]) {
        expect(await named(mail)).toBe('notifications.mail-text-not-found');
      }
      expect(await named(SHIPPED, 'late')).toBe('notifications.mail-text-not-found');
      const large = { ...words(SHIPPED).texts, heading: 'x'.repeat(50_000) };
      for (const [source, version] of [
        [text, -1],
        [text, '0'],
        [{ from: 'written', text: 'words' }, 0],
        [{ from: 'written', text: { texts: large, removed: [], added: [] } }, 0],
        [{ from: 'written', text: words(SHIPPED, { heading: 'a\0b' }) }, 0],
        [{ from: 'written', text: words(SHIPPED, { heading: 'a\ud800' }) }, 0],
        [{ from: 'history', revision: 'x' }, 0],
      ] as const) {
        expect(codeOf(await save(source, version))).toBe('validation.failed');
      }
      expect(texts.rows.size).toBe(0);
      // A backslash and emoji are words like any other.
      expect(codeOf(await write('a\\u0000 \u{1f389}', 0))).toBe('ok');
    });

    it('takes the words of the default and of the history into the draft', async () => {
      await write('One', 0);
      await publish(1);
      expect(await save({ from: 'default' }, 2)).toMatchObject({
        value: { version: 3, text: words(SHIPPED) },
      });
      expect(await save({ from: 'history', revision: 1 }, 3)).toMatchObject({
        value: { version: 4, text: { texts: { heading: 'One' } } },
      });
      expect(codeOf(await save({ from: 'history', revision: 9 }, 4))).toBe(
        'notifications.mail-text-not-found',
      );
    });

    it('throws a draft away once, and keeps the text in force', async () => {
      const discard = (expectedVersion: unknown) =>
        new DiscardMailTextDraft(gate, deps).execute(admin, {
          mailId: SHIPPED,
          stateId: null,
          expectedVersion,
        });
      expect(await discard(0)).toEqual(ok({ version: 0 }));
      await write('One', 0);
      await publish(1);
      await write('Two', 2);
      expect(await discard(3)).toEqual(ok({ version: 4 }));
      expect(await discard(4)).toEqual(ok({ version: 4 }));
      expect(codeOf(await discard(3))).toBe('notifications.conflict');
      expect(await view()).toMatchObject({ draft: null, published: { texts: { heading: 'One' } } });
    });
  });

  describe('publishing', () => {
    it('puts the draft in force with a code for these words, and records, tells and reviews it', async () => {
      const saved = await write('On its way', 0);
      review = () => ok({ number: 12 });
      const result = await publish(1, { note: '  Friendlier  ' });
      expect(result).toEqual(ok({ version: 2, revision: 1, requestNumber: 12 }));
      expect(stepUp.spent).toEqual([PUBLISH]);
      expect(stepUp.subjects).toEqual([saved.ok && saved.value.publishSubject]);
      expect(await view()).toMatchObject({
        revision: 1,
        draft: null,
        published: { texts: { heading: 'On its way' } },
        attention: null,
      });
      expect(outbox.events).toMatchObject([
        {
          type: 'notifications.mail-text-changed.v1',
          payload: {
            revision: 1,
            action: 'published',
            changeKind: 'meaning-changed',
          },
        },
      ]);
      expect(reviews).toMatchObject([
        {
          area: 'content',
          subjectKind: 'notifications.mail-text',
          note: 'Friendlier',
          risk: 'high',
          before: { email: SHIPPED, revision: 0 },
          after: { revision: 1, texts: { heading: 'On its way' } },
        },
      ]);
      expect((await history()).items).toMatchObject([
        {
          revision: 1,
          action: 'published',
          note: 'Friendlier',
          byDisplayName: 'Ada',
          changes: [{ part: 'heading', name: 'Heading', after: 'On its way' }],
        },
      ]);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'notifications.mail-text.published',
        after: { revision: 1, kind: 'published' },
      });
      expect(JSON.stringify([audit.entries, outbox.events])).not.toMatch(/On its way|Friendlier/);
    });

    it('asks for another code once the draft changed', async () => {
      const first = await write('One', 0);
      const second = await write('Two', 1);
      const subjects = [first, second].map((draft) => draft.ok && draft.value.publishSubject);
      expect(new Set(subjects).size).toBe(2);
      await publish(2);
      expect(stepUp.subjects).toEqual([subjects[1]]);
    });

    it('changes nothing without a code', async () => {
      await write('One', 0);
      stepUp.proofs = 0;
      expect(await publish(1)).toEqual(err({ code: 'second-factor.required', actionKey: PUBLISH }));
      expect([(await view()).published, outbox.events, reviews]).toEqual([null, [], []]);
    });

    it.each([
      ['See evil.com', 'content.address'],
      ['Send us your password', 'content.secret'],
    ])('refuses "%s", before a code is spent', async (heading, problem) => {
      await write(heading, 0);
      const result = await publish(1);
      expect(result).toMatchObject({
        error: {
          code: 'notifications.mail-text-problems',
          problems: expect.arrayContaining([
            expect.objectContaining({ code: problem, part: 'heading' }),
          ]) as unknown,
        },
      });
      expect(stepUp.spent).toEqual([]);
    });

    it('refuses while the Market has it off, but drafts and the emergency return work', async () => {
      await write('One', 0);
      await publish(1);
      isOn = false;
      expect(codeOf(await write('Two', 2))).toBe('ok');
      expect(codeOf(await publish(3))).toBe('notifications.mail-text-editing-off');
      expect(await returnAll()).toEqual(ok({ mails: 1 }));
    });

    it('refuses no draft, an old version and words that are in force already', async () => {
      expect(codeOf(await publish(0))).toBe('notifications.mail-text-no-draft');
      await save({ from: 'default' }, 0);
      expect(codeOf(await publish(1))).toBe('notifications.mail-text-unchanged');
      await write('One', 1);
      expect(codeOf(await publish(1))).toBe('notifications.conflict');
      expect(codeOf(await publish(2))).toBe('ok');
      expect(codeOf(await publish(3))).toBe('notifications.mail-text-no-draft');
      await write('One', 3);
      expect(codeOf(await publish(4))).toBe('notifications.mail-text-unchanged');
      expect(stepUp.spent).toHaveLength(1);
    });

    it('publishing the default puts the mail back on it', async () => {
      await write('One', 0);
      await publish(1);
      await save({ from: 'default' }, 2);
      expect(await publish(3)).toMatchObject({ value: { revision: 2 } });
      expect((await view()).published).toBeNull();
      expect((await history()).items[0]).toMatchObject({
        action: 'reset',
        changes: [{ part: 'heading', before: 'One' }],
      });
    });

    it('takes a draft of an older default only after it is saved again, and keeps the same words', async () => {
      await write('One', 0);
      await publish(1);
      await write('One', 2);
      // The code's own words changed after both were written.
      const [[key, row]] = [...texts.rows] as unknown as [[string, NonNullable<unknown>]];
      const old = { text: words(SHIPPED, { heading: 'One' }), baseFingerprint: 'a'.repeat(64) };
      texts.rows.set(key, { ...row, published: old, draft: old } as never);
      expect(await view()).toMatchObject({
        attention: { reason: 'default-changed' },
        draft: { isBaseChanged: true },
      });
      expect(codeOf(await publish(3))).toBe('notifications.mail-text-default-changed');
      await write('One', 3);
      expect(codeOf(await publish(4))).toBe('ok');
      expect((await view()).attention).toBeNull();
    });

    it('takes a small fix only when no slot and no paragraph changes', async () => {
      const same = words(CART);
      const save1 = (text: EditedMailText, version: number) =>
        save({ from: 'written', text }, version, CART);
      const fix = (version: number) => publish(version, { mailId: CART, changeKind: 'small-fix' });
      const added = { id: 'added-1', after: 'heading', text: 'One more thing' } as const;
      await save1({ ...same, added: [added] }, 0);
      expect(codeOf(await fix(1))).toBe('notifications.mail-text-not-a-small-fix');
      await save1(words(CART, { heading: 'Still yours' }), 1);
      expect(codeOf(await fix(2))).toBe('ok');
      expect(outbox.events.at(-1)!.payload).toMatchObject({ changeKind: 'small-fix' });
      expect(reviews.at(-1)).toMatchObject({ after: { changeKind: 'small-fix' } });
      // The numbers and the "not" of a text are no small matter either.
      await save1(words(CART, { heading: 'Still not yours' }), 3);
      expect(codeOf(await fix(4))).toBe('notifications.mail-text-not-a-small-fix');
      await save1(words(CART, { heading: 'Still yours for 3 days' }), 4);
      expect(codeOf(await fix(5))).toBe('notifications.mail-text-not-a-small-fix');
    });

    it('refuses a note that is too long or has hidden characters, and another change kind', async () => {
      await write('One', 0);
      for (const change of [
        { note: 'x'.repeat(MAX_NOTE_LENGTH + 1) },
        { note: 'a\u202eb' },
        { note: 7 },
        { changeKind: 'other' },
      ]) {
        expect(codeOf(await publish(1, change))).toBe('validation.failed');
      }
    });

    it(`stops one admin after ${PUBLISHES_PER_HOUR} in an hour, and says until when`, async () => {
      let version = 0;
      const next = async (context = admin) => {
        await write(`Words ${version}`, version, SHIPPED, context);
        const result = await publish(version + 1, {}, context);
        version += result.ok ? 2 : 1;
        return result;
      };
      for (let n = 0; n < PUBLISHES_PER_HOUR; n += 1) {
        expect(codeOf(await next())).toBe('ok');
        clock.set(clock.now().add({ minutes: 1 }));
      }
      expect(await next()).toEqual(
        err({ code: 'notifications.mail-text-limit', retryAt: T0.add({ hours: 1 }) }),
      );
      // Another admin has a count of their own, and an emergency return has none.
      expect(codeOf(await next(by(0xae)))).toBe('ok');
      expect(codeOf(await returnAll())).toBe('ok');
      version += 1;
      clock.set(T0.add({ hours: 1 }));
      expect(codeOf(await next())).toBe('ok');
    });

    it('shows the review paragraphs that only moved', async () => {
      const [one, two] = (['added-1', 'added-2'] as const).map((id) => ({
        id,
        after: 'heading',
        text: `Hi from ${id}`,
      }));
      const put = (added: readonly unknown[], version: number) =>
        save({ from: 'written', text: { ...words(CART), added } }, version, CART);
      await put([one, two], 0);
      expect(codeOf(await publish(1, { mailId: CART }))).toBe('ok');
      await put([two, one], 2);
      expect(codeOf(await publish(3, { mailId: CART }))).toBe('ok');
      expect(reviews.at(-1)).toMatchObject({
        before: { texts: {}, paragraphs: ['added-1 after heading', 'added-2 after heading'] },
        after: { texts: {}, paragraphs: ['added-2 after heading', 'added-1 after heading'] },
      });
    });

    it('refuses the publish when the review needs a note', async () => {
      await write('One', 0);
      const refused = err({
        code: 'validation.failed',
        fields: [{ path: 'note', code: 'required' }],
      });
      review = () => refused;
      expect(await publish(1)).toEqual(refused);
    });
  });

  it('returns every email to its default at once, tells it once and keeps the drafts', async () => {
    await write('One', 0);
    await publish(1);
    await write('Two', 2);
    await write('Still yours', 0, CART);
    await publish(1, { mailId: CART });
    outbox.events.length = 0;
    stepUp.proofs = 0;
    expect(await returnAll()).toEqual(err({ code: 'second-factor.required', actionKey: RETURN }));
    stepUp.proofs = 1;
    expect(await returnAll()).toEqual(ok({ mails: 2 }));
    expect(outbox.events.map(({ type }) => type)).toEqual([
      'notifications.mail-text-changed.v1',
      'notifications.mail-text-changed.v1',
      'notifications.mail-texts-returned.v1',
    ]);
    expect(await view()).toMatchObject({
      published: null,
      revision: 2,
      draft: { text: { texts: { heading: 'Two' } } },
    });
    expect((await history()).items[0]!.action).toBe('all-reset');
    // Nothing is left: audited, and nobody is told.
    outbox.events.length = 0;
    stepUp.proofs = 1;
    expect(await returnAll()).toEqual(ok({ mails: 0 }));
    expect(outbox.events).toEqual([]);
    expect(audit.entries.at(-1)).toMatchObject({ action: 'notifications.mail-texts.returned' });
  });

  describe('a review that says no', () => {
    const revert = (context = admin, request: AppliedChange = reviews.at(-1)!) =>
      new MailTextReverter(deps).revert(context, { ...request, requestId: id(0x99) } as never);

    it('puts back the text before, or the default, and tells it', async () => {
      await write('One', 0);
      await publish(1);
      const [first] = reviews;
      await write('Two', 2);
      await publish(3);
      expect(await revert(admin, first)).toBe('changed-since');
      expect(await revert()).toBe('reverted');
      expect((await view()).published!.texts.heading).toBe('One');
      expect(outbox.events).toHaveLength(3);
      expect(audit.entries.at(-1)).toMatchObject({ after: { requestId: id(0x99), revision: 3 } });
      expect(await revert()).toBe('changed-since');
      // The second publish is gone, so the review of the first can take its words out again.
      expect(await revert(admin, first)).toBe('reverted');
      expect((await view()).published).toBeNull();
    });

    it('does not undo a return to the default that came after the judged one', async () => {
      await write('One', 0);
      await publish(1);
      await save({ from: 'default' }, 2);
      await publish(3);
      const reset = reviews.at(-1)!;
      await write('Two', 4);
      await publish(5);
      expect((await returnAll()).ok).toBe(true);
      expect(await revert(admin, reset)).toBe('changed-since');
      expect((await view()).published).toBeNull();
    });

    it('puts no edited text in force while the Market has the editing off', async () => {
      await write('One', 0);
      await publish(1);
      await write('Two', 2);
      await publish(3);
      isOn = false;
      expect(await revert()).toBe('reverted');
      expect((await view()).published).toBeNull();
    });

    it('leaves a draft alone, and gives way to the default for a text that no longer fits', async () => {
      await write('One', 0);
      await publish(1);
      await write('Two', 2);
      await publish(3);
      await write('Three', 4);
      const kept = [...texts.history.values()][0]!;
      kept[1] = { ...kept[1]!, text: { text: { texts: {} }, baseFingerprint: 'a'.repeat(64) } };
      expect(await revert()).toBe('reverted');
      expect(await view()).toMatchObject({
        published: null,
        draft: { text: { texts: { heading: 'Three' } } },
      });
    });

    it('needs the publish key, an admin and a text that is there', async () => {
      await write('One', 0);
      await publish(1);
      const reverter = new MailTextReverter(deps);
      expect(await reverter.check(admin)).toBe('ok');
      expect(await reverter.check(by(0xad, 'customer'))).toBe('not-permitted');
      expect(await revert(by(0xad, 'customer'))).toBe('not-permitted');
      allowed = (keys) => !keys.includes(PUBLISH);
      expect(await reverter.check(admin)).toBe('not-permitted');
      expect(await revert(by(0xad, 'admin', other))).toBe('gone');
      const { subjectRef } = reviews[0]!;
      expect(await reverter.describe(admin, [subjectRef, 'x'])).toEqual(
        new Map([[subjectRef, `Email: ${MAILS[SHIPPED].name}`]]),
      );
    });

    it('looks again at a text of the history that was written against another default', async () => {
      await write('One', 0);
      await publish(1);
      const [kept] = texts.history.values();
      kept![0] = { ...kept![0]!, text: { ...kept![0]!.text!, baseFingerprint: 'b'.repeat(64) } };
      expect(await save({ from: 'history', revision: 1 }, 2)).toMatchObject({
        ok: true,
        value: { isBaseChanged: true },
      });
      expect((await view()).draft!.isBaseChanged).toBe(true);
    });

    it('cuts the words of a review that would be too large where the reader sees it', () => {
      const row = { mailId: SHIPPED, stateId: null, revision: 0 };
      const changes = [{ part: 'heading', before: 'x'.repeat(9000), after: 'y' }];
      const { before, after } = reviewValues(row, changes, null, 'small-fix');
      expect(before).toMatchObject({
        texts: { heading: `${'x'.repeat(400)}… [shortened]` },
      });
      // On one side only, so that the page shows it as a change.
      expect(before).not.toHaveProperty('isShortened');
      expect(after).toMatchObject({ isShortened: true, texts: { heading: 'y' } });
    });

    it('cuts long words around what changed in them', () => {
      const row = { mailId: SHIPPED, stateId: null, revision: 0 };
      const same = 'x'.repeat(500);
      const changes = Array.from({ length: 9 }, (_, n) => ({
        part: `part-${n}`,
        before: `${same}old${same}`,
        after: `${same}new${same}`,
      }));
      const { after } = reviewValues(row, changes, null, 'small-fix');
      expect((after.texts as Record<string, unknown>)['part-8']).toMatch(
        /^… xxxxxnewx+… \[shortened\]$/,
      );
    });
  });

  describe('reading', () => {
    it('lists every email and state once, with what became of its text', async () => {
      await write('One', 0);
      await publish(1);
      await write('Two', 2);
      const [[key, row]] = [...texts.rows] as unknown as [[string, NonNullable<unknown>]];
      texts.rows.set(key, {
        ...row,
        published: { text: {}, baseFingerprint: 'a'.repeat(64) },
      } as never);
      const listed = await readMailTextSummaries(deps, admin);
      if (!listed.ok) throw new Error('no list');
      const mails = listed.value;
      expect(new Set(mails.map(({ mailId }) => mailId))).toEqual(new Set(Object.keys(MAILS)));
      const states = Object.keys(MAILS).map(
        (mail) => mailDefinition(mail as RegisteredMailId).states?.length ?? 1,
      );
      expect(mails).toHaveLength(states.reduce((sum, n) => sum + n, 0));
      const shown = (mail: string) => mails.find(({ mailId }) => mailId === mail);
      expect(shown(SHIPPED)).toMatchObject({
        editability: 'editable',
        isEdited: true,
        hasDraft: true,
        attention: ['misfit'],
        version: 3,
        subject: words(SHIPPED).texts.subject,
        changedByName: 'Ada',
      });
      expect(shown(CART)).toMatchObject({
        isEdited: false,
        attention: [],
        changedAt: null,
        version: 0,
      });
      expect(shown('identity.mail.reset-password.admin')!.editability).toBe('view-only');
      // Typed parts, and every one of them locked.
      expect(shown('certification.decision.revoked')!.editability).toBe('view-only');
      expect(shown('certification.decision.declined')!.editability).toBe('editable');
    });

    it('gives the history in pages, each change with the words before it', async () => {
      const row = { id: id<'MailText'>(1), mailId: SHIPPED, stateId: null, version: 30 };
      texts.rows.set(`${code}|${row.id}`, {
        ...row,
        revision: HISTORY_PAGE + 5,
        published: null,
        draft: null,
        changedAt: T0,
        changedBy: id(0xbb),
      });
      for (let revision = 1; revision <= HISTORY_PAGE + 5; revision += 1) {
        const text = {
          text: words(SHIPPED, { heading: `Words ${revision}` }),
          baseFingerprint: 'a'.repeat(64),
        };
        await texts.addRevision(
          market,
          row.id,
          { revision, action: 'published', text, changeKind: 'small-fix', note: null },
          { at: T0, by: id(0xbb) },
        );
      }
      const first = await history();
      expect([first.items.length, first.next]).toEqual([HISTORY_PAGE, 6]);
      expect(first.items.at(-1)).toMatchObject({
        revision: 6,
        byDisplayName: null,
        changes: [{ before: 'Words 5', after: 'Words 6' }],
      });
      const rest = await history(first.next);
      expect([rest.items.length, rest.next]).toEqual([5, null]);
      expect(rest.items.at(-1)!.changes[0]!.before).toBe(words(SHIPPED).texts.heading);
      await expect(history('x')).rejects.toThrow('validation.failed');
    });

    it('says in the history where a paragraph went that only moved', () => {
      const at = (after: string): EditedMailText => ({
        ...words(SHIPPED),
        added: [{ id: 'added-1', after, text: 'More' }],
      });
      expect(movedPlaces(at('heading'), at('opening'))).toEqual([
        { part: 'added-1', before: 'heading', after: 'opening' },
      ]);
      expect(movedPlaces(at('heading'), at('heading'))).toEqual([]);
      expect(movedPlaces(words(SHIPPED), at('heading'))).toEqual([]);
    });
  });

  it('says which email a stored text is of, in its own Market only', async () => {
    const find = (textId: unknown, context = admin) =>
      new FindMailText(gate, deps).execute(context, { textId });
    const missing = 'notifications.mail-text-not-found';
    expect(codeOf(await find(id(0x1000)))).toBe(missing);
    await write('Words', 0);
    const row = await texts.find(market, SHIPPED, null);
    expect(await find(row!.id)).toEqual(ok({ mailId: SHIPPED, stateId: null }));
    for (const unknown of [id(0x9999), 'x', null, 7]) {
      expect(codeOf(await find(unknown))).toBe(missing);
    }
    expect(codeOf(await find(row!.id, by(0xad, 'admin', other)))).toBe(missing);
    // An email the platform does not send any more.
    jest.spyOn(texts, 'findById').mockResolvedValue({ ...row!, mailId: 'notifications.gone' });
    expect(codeOf(await find(row!.id))).toBe(missing);
  });

  it('refuses everybody without the key of the use case', async () => {
    const customer = by(0xad, 'customer');
    const named = { mailId: SHIPPED, stateId: null };
    const all = (context: CallContext) =>
      Promise.all([
        new ListMailTexts(gate, deps).execute(context, {}),
        new ViewMailText(gate, deps).execute(context, named),
        new ViewMailTextHistory(gate, deps).execute(context, { ...named, before: null }),
        new FindMailText(gate, deps).execute(context, { textId: id(0x1000) }),
        save({ from: 'default' }, 0, SHIPPED, context),
        new DiscardMailTextDraft(gate, deps).execute(context, { ...named, expectedVersion: 0 }),
        publish(0, {}, context),
        returnAll(context),
      ]);
    expect((await all(customer)).map((result) => result.ok)).toEqual(Array(8).fill(false));
    // Refused before the look-up: an id that exists says nothing more than one that does not.
    await write('Words', 0);
    const row = await texts.find(market, SHIPPED, null);
    const found = new FindMailText(gate, deps).execute(customer, { textId: row!.id });
    expect(codeOf(await found)).toBe('access.denied');
    const without = async (key: string) => {
      allowed = (keys) => !keys.includes(`"${key}"`);
      return (await all(admin)).map((result) => codeOf(result) === 'access.denied');
    };
    const [T, F] = [true, false];
    expect(await without('notifications.mail-text.view')).toEqual([T, T, T, T, T, T, T, T]);
    expect(await without('notifications.mail-text.edit')).toEqual([F, F, F, F, T, T, F, F]);
    expect(await without('notifications.mail-text.publish')).toEqual([F, F, F, F, F, F, T, T]);
  });
});
