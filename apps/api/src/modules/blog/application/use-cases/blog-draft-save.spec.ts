import { Temporal } from '@mondapac/shared-kernel';
import {
  aCategory,
  content,
  createNews,
  refusal,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import { blogHarness, PRODUCT_A, quietLogs } from '../../../../../test/support/blog-harness';
import { continuesSession } from '../edit-flow';

// Blog upgrade PR 3.3: every draft save names the post's row version it read (two tabs never
// silently overwrite each other), "Keep mine as a new draft", autosave audited once per editing
// session, and the writer's own checks route behind the editor's live "Before review" list.

quietLogs();

describe.each([['AU'], ['ZZ']] as const)('blog draft save in %s', (code) => {
  const writer = (h: ReturnType<typeof blogHarness>) => h.admin('writer', WRITER);
  const saves = (h: ReturnType<typeof blogHarness>) =>
    h.audits.filter((a) => a.action === 'blog.post.save-draft').length;

  it('needs the row version it read and refuses a save over a newer one with conflict.stale', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    expect(post.rowVersion).toBe(await h.base(post.id));

    const missing = refusal(
      await h.cases.updateDraft.execute(writer(h), {
        post: post.id,
        body: { content: content({ categoryId: category }) },
      }),
    );
    expect(missing).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'baseRowVersion', code: 'required' }],
    });
    for (const bad of [-1, 1.5, '3', null]) {
      expect(
        refusal(
          await h.cases.updateDraft.execute(writer(h), {
            post: post.id,
            body: { baseRowVersion: bad, content: content({ categoryId: category }) },
          }),
        ),
      ).toMatchObject({ fields: [{ path: 'baseRowVersion', code: 'type' }] });
    }

    // Tab one saves; tab two still holds the old version and is refused, without a change.
    const first = unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: post.id,
        body: {
          baseRowVersion: post.rowVersion,
          content: content({ categoryId: category, title: 'Tab one' }),
        },
      }),
    );
    expect(first.rowVersion).toBe(post.rowVersion + 1);
    const stale = refusal(
      await h.cases.updateDraft.execute(writer(h), {
        post: post.id,
        body: {
          baseRowVersion: post.rowVersion,
          content: content({ categoryId: category, title: 'Tab two' }),
        },
      }),
    );
    expect(stale).toEqual({ code: 'conflict.stale' });
    const now = unwrap(await h.cases.viewPost.execute(writer(h), { post: post.id }));
    expect(now.open?.content.title).toBe('Tab one');
    // The refused save raised nothing: the row version is still the one tab one answered.
    expect(now.rowVersion).toBe(first.rowVersion);
  });

  it("keeps the sender's text as a new draft version when asked, retiring the open one", async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    const kept = unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: post.id,
        body: {
          baseRowVersion: post.rowVersion,
          newDraft: true,
          content: content({ categoryId: category, title: 'Mine' }),
        },
      }),
    );
    expect(kept.open).toMatchObject({ versionNo: 2, state: 'draft' });
    expect(kept.versions.map((v) => [v.versionNo, v.state])).toEqual([
      [2, 'draft'],
      [1, 'retired'],
    ]);
    expect(
      refusal(
        await h.cases.updateDraft.execute(writer(h), {
          post: post.id,
          body: {
            baseRowVersion: kept.rowVersion,
            newDraft: 'yes',
            content: content({ categoryId: category }),
          },
        }),
      ),
    ).toMatchObject({ fields: [{ path: 'newDraft', code: 'type' }] });
  });

  it('audits autosaves once per editing session, and every manual save', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    const save = async (autosave: boolean, title: string) =>
      unwrap(
        await h.cases.updateDraft.execute(writer(h), {
          post: post.id,
          body: {
            baseRowVersion: await h.base(post.id),
            autosave,
            content: content({ categoryId: category, title }),
          },
        }),
      );

    // The first save of a fresh version is audited, autosave or not.
    h.clock.advance(Temporal.Duration.from({ seconds: 10 }));
    await save(true, 'One');
    expect(saves(h)).toBe(1);
    for (const title of ['Two', 'Three', 'Four']) {
      h.clock.advance(Temporal.Duration.from({ seconds: 10 }));
      await save(true, title);
    }
    expect(saves(h)).toBe(1);
    // A manual save is always audited.
    await save(false, 'Five');
    expect(saves(h)).toBe(2);
    // After a pause longer than the session gap, the next autosave starts a new session.
    h.clock.advance(Temporal.Duration.from({ minutes: 31 }));
    const last = await save(true, 'Six');
    expect(saves(h)).toBe(3);
    expect(last.open?.content.title).toBe('Six');
  });

  it('continues a session only after a save in place, within the gap', () => {
    const t0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
    const fresh = { createdAt: t0, updatedAt: t0 };
    expect(continuesSession(fresh, t0.add({ seconds: 10 }))).toBe(false);
    const saved = { createdAt: t0, updatedAt: t0.add({ minutes: 5 }) };
    expect(continuesSession(saved, t0.add({ minutes: 35 }))).toBe(true);
    expect(continuesSession(saved, t0.add({ minutes: 35, seconds: 1 }))).toBe(false);
  });

  it('stores the products of the cards as links when a draft is saved in place', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    const saved = unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: post.id,
        body: {
          baseRowVersion: post.rowVersion,
          content: content({
            categoryId: category,
            extra: {
              body: [
                { type: 'paragraph', text: 'What to order.' },
                { type: 'product_cards', productIds: [PRODUCT_A] },
              ],
            },
          }),
        },
      }),
    );
    expect(saved.open?.versionNo).toBe(1);
    expect(saved.open?.content.links).toEqual([{ type: 'product', id: PRODUCT_A }]);
  });

  it('answers the writer the checks of the saved draft, without the review key', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    const checks = unwrap(await h.cases.draftChecks.execute(writer(h), { post: post.id }));
    expect(checks.versionNo).toBe(1);
    expect(Array.isArray(checks.findings)).toBe(true);
    // The reviewer's route stays closed to a writer.
    expect(refusal(await h.cases.runChecks.execute(writer(h), { post: post.id })).code).toBe(
      'access.denied',
    );
    expect(
      refusal(await h.cases.draftChecks.execute(h.admin('reader', [WRITER[0]!]), { post: post.id }))
        .code,
    ).toBe('access.denied');
  });
});
