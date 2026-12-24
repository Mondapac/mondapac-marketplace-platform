'use client';

import {
  Badge,
  Banner,
  BackLink,
  Button,
  LinkButton,
  LoadError,
  Menu,
  Select,
  Tabs,
  TextAreaField,
  TextField,
  tabIdOf,
  toast,
  FormSkeleton,
  useConfirm,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { callApi } from '../../api/client.ts';
import { API_BLOG_POSTS, API_BLOG_TAXONOMY, BLOG_PATH, postPath } from '../types.ts';
import { categoryChoices } from './category-options.ts';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import { BlockEditor } from './block-editor.tsx';
import { EventDetailsCard, EventStatusCard } from './event-cards.tsx';
import { blankEvent, eventStatusOf } from './event-model.ts';
import {
  NEW_BLOCK_TYPES,
  contentOf,
  coverNeedsAlt,
  draftOf,
  isBlank,
  isDirty,
  type Draft,
} from './editor-model.ts';
import { ImageChooser } from './image-chooser.tsx';
import {
  AUTOSAVE_DELAY_MS,
  autosaves,
  dropLocal,
  keepLocal,
  offersRestore,
  readLocal,
  restoresOverNewer,
  wordCount,
  type LocalCopy,
  type SaveState,
} from './autosave-model.ts';
import { BeforeReview, type LiveChecks } from './before-review.tsx';
import { HistoryTab } from './history-tab.tsx';
import { LinksTab } from './links-tab.tsx';
import { PostPreviewButton, usePostPreview } from './post-preview-button.tsx';
import { SaveStatus } from './save-status.tsx';
import { SeoTab } from './seo-tab.tsx';
import { TagCombobox, type CreateTagResult } from './tag-combobox.tsx';
import { pickQuery, type TagOption, type TagPickAnswer } from './tag-model.ts';
import { bodyIsFreshTemplate, templateBlocks, type TemplateId } from './templates.ts';
import { editorProblemOf, reasonFor, type EditorProblem } from './editor-errors.ts';
import { duplicateErrorKey } from '../list/posts-row-actions.tsx';
import { LIMITS, type ChecksBody, type Finding, type PostDetail, type Taxonomy } from './types.ts';

type Load = 'loading' | 'ready' | 'failed';
const LOCKED: readonly string[] = ['in_review', 'scheduled', 'archived'];
const SEVERITY_TONE = { error: 'critical', warning: 'attention', notice: 'info' } as const;
/** The panes of the editor: the text, and the side tabs. On a phone each is a screen of its own. */
type Pane = 'write' | 'post' | 'seo' | 'links' | 'history';
/** What a block, field or check line focuses in the text and the side tabs. */
const FIELD = 'textarea, input, select, [role="combobox"], button';
const SIDE_PANEL = 'post-editor-side';

/** The pane that shows a refused path: SEO text, the post's own text, or the Post tab. */
function paneOf(path: string): Pane {
  if (path.startsWith('content.seo')) return 'seo';
  if (path.startsWith('content.links')) return 'links';
  if (/^content\.(title|excerpt|body)\b/u.test(path)) return 'write';
  return 'post';
}
const PANE_ORDER: readonly Pane[] = ['write', 'post', 'seo', 'links'];

/** The draft block a saved body path (`body[3]`) names: blank blocks are never saved. */
function blockKeyAt(blocks: Draft['blocks'], path: string): string | null {
  const match = /^body\[(\d+)\]/u.exec(path);
  if (match === null) return null;
  let index = Number(match[1]);
  for (const block of blocks) {
    if (isBlank(block)) continue;
    if (index === 0) return block.key;
    index -= 1;
  }
  return null;
}

/**
 * Keeps the editor's own blocks after a save when they say what was saved: blank blocks (a
 * template's empty blocks with their hints, or one just added) are never saved, so the server's
 * answer would drop them from the screen.
 */
function keepBlocks(next: Draft, mine: Draft | undefined): Draft {
  if (mine === undefined) return next;
  const same =
    JSON.stringify(contentOf({ ...next, blocks: mine.blocks }).body) ===
    JSON.stringify(contentOf(next).body);
  return same ? { ...next, blocks: mine.blocks } : next;
}

/** Why a tag could not be created, as a `blog.editor.tags.error` key. */
function tagRefusal(code: string, status: number): string {
  if (code === 'blog.tag-slug-taken') return 'error.taken';
  if (status === 403) return 'error.denied';
  if (status === 400) return 'error.invalid';
  return 'error.unknown';
}

/**
 * The editor of one post (blog upgrade spec, section 6): a top bar (back, state, version, Run checks,
 * Send for review), the text in the middle as a reader sees it (title, excerpt, blocks), and a side
 * column with the tabs Post (category, tags, cover, address, author, event) and SEO (search text
 * with the Google and share previews). On a phone the side tabs move to a bar at the bottom and each
 * opens as its own screen. Save draft writes the whole content; Send for review saves first and
 * then asks the backend, whose automatic checks may refuse and say why.
 *
 * The side column also has Links (what the post links to) and History (its versions), and the Post
 * tab ends with "Before review": the API's checks of the saved draft, read again after every save,
 * and the word count. A draft written by this person saves by itself 10 seconds after typing stops
 * (sample 6b); every other post keeps the manual Save of the save bar. Every save sends the post's
 * row version it read, so a change made in another tab or by someone else is never overwritten
 * without asking (409 `conflict.stale`).
 */
export function PostEditor({
  postId,
  canEdit,
  canReview,
  canUploadMedia,
  canCreateTag = false,
  canPickProducts = true,
  canPickStores = true,
  csrfToken,
  zone,
  start,
  accountId = '',
  canPickBrands = false,
  canPickCategories = true,
}: {
  readonly postId: string;
  readonly canEdit: boolean;
  readonly canReview: boolean;
  /** The session holds `blog.media.edit`: the picture picker offers Upload. */
  readonly canUploadMedia: boolean;
  /**
   * The session may create a tag from the editor: every writer holding `blog.post.edit` (john,
   * Q2; blog upgrade PR 1.2).
   */
  readonly canCreateTag?: boolean;
  /** The session may read the Products list (`catalog.product.view`): product cards are offered. */
  readonly canPickProducts?: boolean;
  /** The session may read the Sellers list (`sellers.seller.view`): seller cards are offered. */
  readonly canPickStores?: boolean;
  readonly csrfToken: string;
  /** The Market's zone, the default of an event's time zone. */
  readonly zone: string;
  /** The template the new post started from (`?start=`), whose empty blocks are laid out once. */
  readonly start?: TemplateId | undefined;
  /** The signed-in account: its own open draft saves by itself. */
  readonly accountId?: string;
  /** The session may read the Brands list (`catalog.brand.read`): the Links tab picks brands. */
  readonly canPickBrands?: boolean;
  /** The Links tab picks categories of the buyer site's tree. */
  readonly canPickCategories?: boolean;
}) {
  const t = useTranslations('blog.editor');
  const tr = useTranslations('route');
  const tc = useTranslations('blog');
  const tt = useTranslations('blog.editor.template');
  const tl = useTranslations('blog.list.actions');
  const tAll = useTranslations();
  const locale = useLocale();
  const [pane, setPane] = useState<Pane>('write');
  /** After a refused save: the pane whose first invalid field takes focus once it shows. */
  const [focusPane, setFocusPane] = useState<Pane | null>(null);
  /** The template is laid out on the first read only. */
  const seeded = useRef(false);
  const [load, setLoad] = useState<Load>('loading');
  const [post, setPost] = useState<PostDetail | null>(null);
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const draftRef = useRef<Draft | null>(null);
  draftRef.current = draft;
  /** Whether this post autosaves, for the browser's online event. */
  const autoRef = useRef(false);
  const [saved, setSaved] = useState<Draft | null>(null);
  const savedRef = useRef<Draft | null>(null);
  savedRef.current = saved;
  /**
   * The post's row version the text on screen was written on, sent as `baseRowVersion`. It moves
   * only when the screen takes the server's text (open, a save, Reload) - never when the post is
   * read again for another reason, so a save never covers a change the screen has not shown.
   */
  const baseRef = useRef(0);
  /** An autosave on its way: Save, Send for review, Duplicate and Keep mine wait for it. */
  const autosaving = useRef<Promise<boolean> | null>(null);
  /** The text the last save sent: after a refusal, a change to it says "Unsaved changes". */
  const lastSent = useRef<Draft | null>(null);
  /** "Keep mine" did not get through: Try again (or coming back online) repeats it, not a save. */
  const keepingMine = useRef(false);
  const [busy, setBusy] = useState<'save' | 'submit' | 'checks' | null>(null);
  const [problem, setProblem] = useState<EditorProblem | null>(null);
  const [findings, setFindings] = useState<readonly Finding[] | null>(null);
  /** Where the autosave stands (top bar) and the live "Before review" checks. */
  const [saveState, setSaveState] = useState<SaveState>({ kind: 'idle' });
  const [liveChecks, setLiveChecks] = useState<LiveChecks | null>(null);
  /** Text this browser holds that is newer than the server's, offered back once on open. */
  const confirm = useConfirm();
  const [restore, setRestore] = useState<LocalCopy | null>(null);
  /** A check line or a field to fix asked for this place: focused once its pane shows. */
  const [goTo, setGoTo] = useState<{ readonly pane: Pane; readonly selector: string } | null>(null);
  const working = useRef(false);
  const altBox = useRef<HTMLDivElement>(null);
  // The cover alt text is asked for after the person leaves the field or tries to save.
  const [altTouched, setAltTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const focusCoverAlt = useCallback(() => altBox.current?.querySelector('input')?.focus(), []);

  const apply = useCallback(
    (detail: PostDetail, mine?: Draft) => {
      const version = detail.open ?? detail.live;
      setPost(detail);
      baseRef.current = detail.rowVersion;
      if (version !== null) {
        const next = draftOf(version.content, detail.slug, zone);
        const fresh =
          !seeded.current &&
          start !== undefined &&
          detail.open !== null &&
          bodyIsFreshTemplate(start, detail.open.content.body, (key) => tt(key));
        seeded.current = true;
        // The template's empty blocks are never saved, so the draft stays clean.
        setDraft(
          fresh
            ? {
                ...next,
                // A card the session cannot pick is left out of the layout.
                blocks: templateBlocks(start, (key) => tt(key)).filter(
                  (block) =>
                    (block.type !== 'product_cards' || canPickProducts) &&
                    (block.type !== 'seller_card' || canPickStores),
                ),
              }
            : keepBlocks(next, mine),
        );
        setSaved(next);
        if (start !== undefined && typeof window !== 'undefined') {
          // A reload opens the post as saved, without the template's hints.
          window.history.replaceState(window.history.state, '', postPath(detail.id));
        }
      }
    },
    [zone, start, tt, canPickProducts, canPickStores],
  );

  /** Reads the API's checks of the saved working version, for the live "Before review" list. */
  const loadChecks = useCallback(
    async (detail: PostDetail) => {
      if (!canEdit || detail.ownerType !== 'platform' || detail.open === null) {
        setLiveChecks(null);
        return;
      }
      setLiveChecks((current) => current ?? { state: 'loading' });
      const result = await callApi<ChecksBody>('GET', `${API_BLOG_POSTS}/${postId}/draft-checks`);
      setLiveChecks(
        result.ok && Array.isArray(result.body.findings)
          ? { state: 'ready', findings: result.body.findings }
          : { state: 'failed' },
      );
    },
    [canEdit, postId],
  );

  const fetchAll = useCallback(async () => {
    setLoad('loading');
    const [one, tax] = await Promise.all([
      callApi<PostDetail>('GET', `${API_BLOG_POSTS}/${postId}`),
      callApi<Taxonomy>('GET', API_BLOG_TAXONOMY),
    ]);
    for (const result of [one, tax]) {
      if (!result.ok && result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
    }
    if (!one.ok || !tax.ok) {
      setLoad('failed');
      return;
    }
    setTaxonomy(tax.body);
    apply(one.body);
    setLoad('ready');
    const kept = readLocal(postId);
    if (canEdit && offersRestore(kept, one.body)) setRestore(kept);
    else if (kept !== null) dropLocal(postId);
    void loadChecks(one.body);
  }, [postId, apply, canEdit, loadChecks]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const dirty = draft !== null && saved !== null && isDirty(draft, saved);
  const preview = usePostPreview({
    postId,
    version: post?.open ? 'open' : post?.live ? 'live' : null,
    unsaved: dirty,
    csrfToken,
  });
  // Leaving with unsaved text asks first (the dialog the settings pages use), for a link in the
  // panel as well as for closing or reloading the tab.
  const leaveGuard = useEditorLeaveGuard(dirty, t('title'));

  const locked = post === null || LOCKED.includes(post.status);
  const reason = (path: string) => reasonFor(problem, path);
  /** This person's own open draft saves by itself; any other post keeps the save bar. */
  const auto = post !== null && !locked && autosaves(post, accountId, canEdit);
  autoRef.current = auto;
  const stopped = saveState.kind === 'conflict' || restore !== null;

  // While something is unsaved, a copy waits in this browser (offered back on the next open).
  useEffect(() => {
    if (!dirty || draft === null || post === null || !canEdit || restore !== null) return;
    const timer = window.setTimeout(
      () =>
        keepLocal(postId, {
          content: contentOf(draft),
          slug: draft.slug.trim(),
          base: baseRef.current,
          at: Date.now(),
        }),
      1000,
    );
    return () => window.clearTimeout(timer);
  }, [dirty, draft, post, postId, canEdit, restore]);

  /** The latest `save`, for timers and the browser's online event. */
  const saveRef = useRef<typeof save | null>(null);
  const keepMineRef = useRef<typeof keepMine | null>(null);
  /** The text a refused autosave sent: it is not sent again until it changes. */
  const refusedDraft = useRef<Draft | null>(null);
  const stateRef = useRef(saveState);
  stateRef.current = saveState;

  const autosaveNow = useCallback(async () => {
    if (working.current || autosaving.current || saveRef.current === null) return;
    // A "Keep mine" that was refused (a field to fix, a failure) is what the next save repeats:
    // never an in-place save over the newer version.
    if (keepingMine.current) {
      void keepMineRef.current?.();
      return;
    }
    const sent = draftRef.current;
    const pending = saveRef.current({ autosave: true });
    autosaving.current = pending;
    const done = await pending;
    autosaving.current = null;
    refusedDraft.current = done ? null : sent;
  }, []);

  // Ten seconds after typing stops, the draft is saved (each change restarts the wait).
  useEffect(() => {
    if (!auto || !dirty || stopped || busy !== null) return;
    if (saveState.kind === 'saving' || saveState.kind === 'offline') return;
    if (refusedDraft.current === draft) return;
    const timer = window.setTimeout(() => void autosaveNow(), AUTOSAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [auto, dirty, stopped, busy, saveState.kind, draft, autosaveNow]);

  // Back online: the text kept in this browser is saved at once.
  useEffect(() => {
    const back = () => {
      if (stateRef.current.kind !== 'offline') return;
      refusedDraft.current = null;
      if (keepingMine.current) void keepMineRef.current?.();
      // A post without autosave is saved by the person, with the save bar's button.
      else if (autoRef.current) void autosaveNow();
      else setSaveState({ kind: 'idle' });
    };
    window.addEventListener('online', back);
    return () => window.removeEventListener('online', back);
  }, [autosaveNow]);

  useEffect(() => {
    // A check line or "Fix 1 field" asked for a place: focus it once its pane shows.
    if (goTo === null || busy !== null) return;
    const target = document.querySelector<HTMLElement>(goTo.selector);
    const field = target?.matches(FIELD) ? target : target?.querySelector<HTMLElement>(FIELD);
    if (field) {
      field.focus({ preventScroll: true });
      field.scrollIntoView?.({ block: 'center' });
    }
    setGoTo(null);
  }, [goTo, pane, busy]);
  // The saved category stays a choice even when merged or archived since, marked, so the field
  // still says where the post is filed; only active categories are offered otherwise.
  const savedCategoryId = saved === null || saved.categoryId === '' ? null : saved.categoryId;
  const categories = useMemo(
    () =>
      taxonomy === null
        ? []
        : categoryChoices(taxonomy.categories, locale, savedCategoryId, (label, state) =>
            t(state === 'merged' ? 'field.category-merged' : 'field.category-archived', {
              name: label,
            }),
          ),
    [taxonomy, locale, savedCategoryId, t],
  );

  /** The tag picker's server search: matches, the exact name, similar names, the picked tags. */
  const searchTags = useCallback(
    async (text: string, picked: readonly string[]): Promise<TagPickAnswer | null> => {
      const result = await callApi<TagPickAnswer>(
        'GET',
        `${API_BLOG_TAXONOMY}/tags/pick?${pickQuery(text, picked)}`,
      );
      if (result.ok) return result.body;
      if (result.failure.status === 401) window.location.assign('/session-ended');
      return null;
    },
    [],
  );

  /** Creates a tag from the editor (any writer, john Q2); the picker adds it to the post. */
  async function createTag(name: string): Promise<CreateTagResult> {
    const result = await callApi<TagOption>(
      'POST',
      `${API_BLOG_TAXONOMY}/tags/inline`,
      { name },
      csrfToken,
    );
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      return { ok: false, reason: tagRefusal(result.failure.code, result.failure.status) };
    }
    const tag = result.body;
    toast.success(t('tags.created', { name: tag.name }));
    return { ok: true, tag };
  }

  /** Opens the first pane (text, Post, SEO) that has a refused field, and focuses that field. */
  function showFirstError(panes: readonly Pane[]) {
    const target = PANE_ORDER.find((candidate) => panes.includes(candidate));
    if (target === undefined) return;
    setPane(target);
    setFocusPane(target);
  }

  useEffect(() => {
    // The fields stay disabled while the save (or Send for review) is still busy.
    if (focusPane === null || busy !== null) return;
    const field = document
      .querySelector(`[data-pane="${focusPane}"]`)
      ?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) {
      field.focus({ preventScroll: true });
      // In the middle of the screen, so its error line stays clear of the save bar.
      field.scrollIntoView?.({ block: 'center' });
    }
    setFocusPane(null);
  }, [focusPane, pane, busy]);

  /**
   * Reads the post again after the event's status changed. With nothing unsaved the screen takes
   * the server's post (text and row version together); with unsaved text only the rest is shown
   * and the text keeps its own row version, so its next save meets the conflict choice instead of
   * covering the change.
   */
  async function refreshLive() {
    const one = await callApi<PostDetail>('GET', `${API_BLOG_POSTS}/${postId}`);
    if (!one.ok) return;
    const mine = draftRef.current;
    const kept = savedRef.current;
    if (mine !== null && kept !== null && !isDirty(mine, kept)) apply(one.body, mine);
    else setPost(one.body);
  }

  /** Whether the text on screen differs from the last saved text, now (after an await). */
  const unsavedNow = () =>
    draftRef.current !== null &&
    savedRef.current !== null &&
    isDirty(draftRef.current, savedRef.current);

  /**
   * Writes the draft; true when it is saved. Every save names the row version the editor read: a
   * post changed since is refused (`conflict.stale`) and the text stays on screen until the person
   * chooses (Reload their version, or Keep mine as a new draft). `base` overrides it for "Keep mine".
   */
  async function save(
    options: {
      readonly autosave?: boolean;
      readonly newDraft?: boolean;
      readonly base?: number;
      /** False when Send for review follows at once (it runs the checks itself). */
      readonly checks?: boolean;
    } = {},
  ): Promise<boolean> {
    const sent = draftRef.current;
    if (sent === null) return false;
    lastSent.current = sent;
    setSaveState({ kind: 'saving' });
    const result = await callApi<PostDetail>(
      'PUT',
      `${API_BLOG_POSTS}/${postId}/draft`,
      {
        baseRowVersion: options.base ?? baseRef.current,
        content: contentOf(sent),
        slug: sent.slug.trim(),
        ...(options.autosave ? { autosave: true } : {}),
        ...(options.newDraft ? { newDraft: true } : {}),
      },
      csrfToken,
    );
    if (!result.ok) {
      const { failure } = result;
      if (failure.status === 401) {
        window.location.assign('/session-ended');
        return false;
      }
      if (failure.code === 'conflict.stale') {
        // Never reloaded by itself: that would drop the text on screen.
        setSaveState({ kind: 'conflict' });
        setProblem(null);
        return false;
      }
      if (failure.status === 0 && typeof navigator !== 'undefined' && !navigator.onLine) {
        setSaveState({ kind: 'offline' });
        return false;
      }
      const next = editorProblemOf(failure);
      setProblem(next);
      setSaveState(
        next.fields.length > 0
          ? { kind: 'invalid', count: next.fields.length }
          : { kind: 'failed' },
      );
      if (next.reload) void fetchAll();
      else if (!options.autosave) showFirstError(next.fields.map((field) => paneOf(field.path)));
      return false;
    }
    setProblem(null);
    setSaveState({ kind: 'saved', at: Date.now() });
    baseRef.current = result.body.rowVersion;
    dropLocal(postId);
    // The screen keeps what the person has: what was sent is now the saved copy, and text typed
    // while the save was on its way stays on screen, unsaved (the server's answer is the same text,
    // trimmed; putting it back would move the caret of someone still typing).
    setPost(result.body);
    setSaved(sent);
    // Read at once by a Send for review or Duplicate that waited for this save.
    savedRef.current = sent;
    if (options.checks !== false) void loadChecks(result.body);
    return true;
  }
  saveRef.current = save;

  /** Moves to the place a check finding names (a saved path such as `body[3]` or `coverAlt`). */
  function goToPath(path: string) {
    if (draft === null) return;
    const key = blockKeyAt(draft.blocks, path);
    const target: { pane: Pane; selector: string } =
      key !== null
        ? { pane: 'write', selector: `[data-block="${key}"] [data-fields]` }
        : path === 'title' || path === 'excerpt'
          ? { pane: 'write', selector: `[data-field="${path}"]` }
          : path.startsWith('seo')
            ? { pane: 'seo', selector: '[data-pane="seo"]' }
            : path.startsWith('links')
              ? { pane: 'links', selector: '[data-pane="links"]' }
              : path.startsWith('cover')
                ? { pane: 'post', selector: '[data-field="cover"]' }
                : path.startsWith('event')
                  ? { pane: 'post', selector: '[data-field="event"]' }
                  : path === 'categoryId'
                    ? { pane: 'post', selector: '[data-field="category"]' }
                    : { pane: 'post', selector: '[data-pane="post"]' };
    setPane(target.pane);
    setGoTo(target);
  }

  /** "Keep mine as a new draft": the text on screen is saved over the newer post as a new version. */
  async function keepMine() {
    if (working.current) return;
    working.current = true;
    setBusy('save');
    await autosaving.current;
    keepingMine.current = true;
    const fresh = await callApi<PostDetail>('GET', `${API_BLOG_POSTS}/${postId}`);
    if (fresh.ok) {
      setPost(fresh.body);
      if (await save({ newDraft: true, base: fresh.body.rowVersion })) {
        keepingMine.current = false;
        refusedDraft.current = null;
        toast.success(t('autosave.kept-toast'));
      } else {
        // Not sent again by itself until the text changes (or Try again).
        refusedDraft.current = draftRef.current;
      }
    } else if (fresh.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      setSaveState({ kind: 'conflict' });
    }
    working.current = false;
    setBusy(null);
  }

  keepMineRef.current = keepMine;

  /** "Reload their version": the text on screen (and in this browser) gives way to the server's. */
  function reloadTheirs() {
    dropLocal(postId);
    refusedDraft.current = null;
    keepingMine.current = false;
    setSaveState({ kind: 'idle' });
    setProblem(null);
    void fetchAll();
  }

  async function onSave() {
    if (working.current) return;
    setAttempted(true);
    working.current = true;
    setBusy('save');
    setFindings(null);
    await autosaving.current;
    if (keepingMine.current) {
      working.current = false;
      setBusy(null);
      await keepMine();
      return;
    }
    const ok = await save();
    working.current = false;
    setBusy(null);
    if (ok) toast.success(t('saved-toast'));
    else if (draft !== null && coverNeedsAlt(draft)) showFirstError(['post']);
  }

  async function onSubmit() {
    if (working.current || post === null) return;
    setAttempted(true);
    working.current = true;
    setBusy('submit');
    setFindings(null);
    // An autosave on its way finishes first; then whatever is still unsaved is saved.
    await autosaving.current;
    const ok = !unsavedNow() || (await save({ checks: false }));
    if (ok) {
      const result = await callApi<PostDetail>(
        'POST',
        `${API_BLOG_POSTS}/${postId}/submit`,
        undefined,
        csrfToken,
      );
      if (result.ok) {
        setProblem(null);
        apply(result.body);
        toast.success(t('submitted-toast'));
      } else if (result.failure.status === 401) {
        window.location.assign('/session-ended');
      } else {
        const next = editorProblemOf(result.failure);
        setProblem(next);
        if (next.findings.length > 0) setFindings(next.findings);
        if (next.reload) void fetchAll();
      }
    }
    working.current = false;
    setBusy(null);
  }

  /**
   * Duplicate (blog upgrade 5.1): a new draft, a full copy of the post's newest saved version, opened
   * in the editor. Unsaved text is saved first, so the copy holds what the screen shows.
   */
  async function onDuplicate() {
    if (working.current) return;
    working.current = true;
    setBusy('save');
    await autosaving.current;
    const ready = !unsavedNow() || (await save({ checks: false }));
    const result = ready
      ? await callApi<{ readonly id: string }>(
          'POST',
          `${API_BLOG_POSTS}/${postId}/duplicate`,
          undefined,
          csrfToken,
        )
      : null;
    working.current = false;
    setBusy(null);
    if (result === null) return;
    if (result.ok) {
      toast.success(tl('duplicated'));
      window.location.assign(postPath(result.body.id));
    } else if (result.failure.status === 401) {
      window.location.assign('/session-ended');
    } else {
      toast.error(tAll(duplicateErrorKey(result.failure)));
    }
  }

  async function onChecks() {
    if (working.current) return;
    working.current = true;
    setBusy('checks');
    const result = await callApi<ChecksBody>('GET', `${API_BLOG_POSTS}/${postId}/checks`);
    working.current = false;
    setBusy(null);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      else setProblem(editorProblemOf(result.failure));
      return;
    }
    setProblem(null);
    setFindings(result.body.findings);
  }

  if (load === 'loading') {
    return (
      <FormSkeleton
        label={t('loading')}
        slowLabel={tr('slow')}
        sections={[{ fields: 3 }, { fields: 2 }, { fields: 3 }]}
      />
    );
  }
  if (load === 'failed' || post === null || draft === null || taxonomy === null) {
    return (
      <LoadError
        className="flex flex-col items-start gap-3 rounded-lg border border-line bg-surface p-6"
        message={t('load-error')}
        retryLabel={t('retry')}
        onRetry={() => void fetchAll()}
      />
    );
  }

  const version = post.open ?? post.live;
  const set = (patch: Partial<Draft>) => setDraft({ ...draft, ...patch });
  const disabled = locked || !canEdit || busy !== null;
  const note = post.open?.decisionNote;
  const liveStatus = eventStatusOf(post.live?.content.event ?? null);
  /** The side tab shown beside the text: Post while the phone shows the text. */
  const side: Exclude<Pane, 'write'> = pane === 'write' ? 'post' : pane;
  // A pane with a refused field (or the cover alt text the editor asks for) says so on its tab.
  const errorPanes = new Set<Pane>((problem?.fields ?? []).map((field) => paneOf(field.path)));
  if (coverNeedsAlt(draft) && (altTouched || attempted)) errorPanes.add('post');
  const tabOf = (id: Pane, label: string) =>
    errorPanes.has(id)
      ? { id, label, tone: 'critical' as const, srHint: t('tab.has-errors') }
      : { id, label };
  const sideTabs = [
    tabOf('post', t('tab.post')),
    tabOf('seo', t('tab.seo')),
    tabOf('links', t('tab.links')),
    tabOf('history', t('tab.history')),
  ];
  const phoneTabs = [tabOf('write', t('tab.write')), ...sideTabs];
  // An autosaving draft needs no save bar: the top bar says where the saving stands.
  const saveBarShown = !auto && !(disabled && busy === null);
  const counted = wordCount(contentOf(draft).body);
  const checksOff = disabled || post.open === null || dirty;
  const duplicateItem =
    canEdit && post.ownerType === 'platform' && version !== null
      ? [
          {
            id: 'duplicate',
            label: tl('duplicate'),
            disabled: busy !== null,
            onSelect: () => void onDuplicate(),
          },
        ]
      : [];
  const more = duplicateItem;
  const phoneMore = [
    ...(preview.shown
      ? [{ id: 'preview', label: preview.label, disabled: preview.busy, onSelect: preview.open }]
      : []),
    ...(canReview
      ? [
          {
            id: 'checks',
            label: t('run-checks'),
            disabled: checksOff,
            onSelect: () => void onChecks(),
          },
        ]
      : []),
    ...duplicateItem,
  ];

  return (
    <div className="flex flex-col gap-4 pb-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] md:pb-0">
      <header
        aria-label={t('top-bar')}
        // Under the shell's own sticky top bar (z-30), at its height on a phone and above.
        className="sticky top-(--mp-size-topbar-phone) z-20 -mx-1 flex min-h-16 items-center justify-between gap-3 border-b border-line bg-page px-1 py-2 md:top-(--mp-size-topbar)"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <BackLink href={BLOG_PATH} label={t('back')} />
          <Badge tone={post.status === 'published' ? 'success' : 'neutral'}>
            {tc(`state.${post.status}`)}
          </Badge>
          <span className="hidden text-sm text-fg-muted sm:inline">
            {version === null ? '' : t('version', { n: version.versionNo })}
          </span>
          {(auto && (saveState.kind !== 'idle' || dirty)) ||
          saveState.kind === 'conflict' ||
          saveState.kind === 'offline' ? (
            <SaveStatus
              state={saveState}
              dirty={saveState.kind === 'invalid' ? draft !== lastSent.current : dirty}
              onRetry={() => {
                refusedDraft.current = null;
                if (keepingMine.current) void keepMine();
                else void autosaveNow();
              }}
              onFix={() => showFirstError((problem?.fields ?? []).map((f) => paneOf(f.path)))}
            />
          ) : (
            <span role="status" className="text-sm text-fg-muted">
              {/* While something is unsaved the save bar says so. */}
              {dirty ? (
                ''
              ) : (
                <>
                  <span className="sm:hidden">{t('saved-short')}</span>
                  <span className="hidden sm:inline">{t('all-saved')}</span>
                </>
              )}
            </span>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <PostPreviewButton preview={preview} />
          {canReview ? (
            <span className="hidden sm:inline-flex">
              <Button
                variant="secondary"
                loading={busy === 'checks'}
                disabled={checksOff}
                onClick={() => void onChecks()}
              >
                {t('run-checks')}
              </Button>
            </span>
          ) : null}
          {phoneMore.length > 0 ? (
            // On a phone Preview, Run checks and Duplicate wait in a menu, so the top bar stays one
            // row (sample 7).
            <span className="sm:hidden">
              <Menu label={t('more-actions')} items={phoneMore} />
            </span>
          ) : null}
          <Button
            loading={busy === 'submit'}
            disabled={disabled || (post.open === null && !dirty)}
            onClick={() => void onSubmit()}
          >
            {t('submit')}
          </Button>
          {more.length > 0 ? (
            // After Send for review, a small More menu holds Duplicate (spec sample 6).
            <span className="hidden sm:inline-flex">
              <Menu label={t('more-actions')} items={more} />
            </span>
          ) : null}
        </div>
      </header>
      {canReview && post.status === 'in_review' ? (
        <Banner tone="info">
          <LinkButton variant="secondary" href={`${postPath(postId)}/review`}>
            {t('go-review')}
          </LinkButton>
        </Banner>
      ) : null}
      {restore !== null ? (
        <Banner tone="attention">
          <span className="flex flex-col gap-2">
            <strong>{t('autosave.restore-title')}</strong>
            {confirm.dialog}
            <span>
              {t(
                restoresOverNewer(restore, baseRef.current)
                  ? 'autosave.restore-banner-changed'
                  : 'autosave.restore-banner',
              )}
            </span>
            <span className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  setDraft(draftOf(restore.content, restore.slug, zone));
                  setRestore(null);
                  // Written on an older version than the server's: the person chooses, as in a
                  // conflict (Reload their version, or Keep mine as a new draft).
                  if (restoresOverNewer(restore, baseRef.current)) {
                    baseRef.current = restore.base;
                    setSaveState({ kind: 'conflict' });
                  }
                }}
              >
                {t('autosave.restore')}
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  confirm.ask({
                    title: t('autosave.discard-title'),
                    body: t('autosave.discard-body'),
                    confirmLabel: t('autosave.discard'),
                    cancelLabel: t('autosave.discard-cancel'),
                    onConfirm: () => {
                      dropLocal(postId);
                      setRestore(null);
                    },
                  })
                }
              >
                {t('autosave.discard')}
              </Button>
            </span>
          </span>
        </Banner>
      ) : null}
      {saveState.kind === 'conflict' ? (
        <Banner tone="critical">
          <span className="flex flex-col gap-2">
            <span>{t('autosave.conflict-banner')}</span>
            <span className="flex flex-wrap gap-2">
              <Button variant="secondary" disabled={busy !== null} onClick={reloadTheirs}>
                {t('autosave.reload')}
              </Button>
              <Button loading={busy === 'save'} onClick={() => void keepMine()}>
                {t('autosave.keep')}
              </Button>
            </span>
          </span>
        </Banner>
      ) : null}
      {!canEdit ? <Banner tone="info">{t('read-only')}</Banner> : null}
      {locked ? <Banner tone="info">{t(`locked.${post.status}`)}</Banner> : null}
      {post.open?.editedByReviewer ? <Banner tone="info">{t('edited-by-reviewer')}</Banner> : null}
      {note ? <Banner tone="attention">{t('changes-requested', { note })}</Banner> : null}
      {problem !== null ? (
        <Banner tone="critical">
          <span>{t(problem.key.replace('blog.editor.', ''))}</span>
        </Banner>
      ) : null}
      {findings !== null ? (
        <section
          aria-label={t('checks.title')}
          className="rounded-lg border border-line bg-surface p-4"
        >
          <h2 className="mb-2 text-base font-semibold">{t('checks.title')}</h2>
          {findings.length === 0 ? (
            <p className="text-fg-muted">{t('checks.none')}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {findings.map((finding, index) => (
                <li key={`${finding.code}-${finding.path ?? ''}-${index}`} className="flex gap-2">
                  <Badge tone={SEVERITY_TONE[finding.severity]}>
                    {t(`checks.severity.${finding.severity}`)}
                  </Badge>
                  <span>
                    {t.has(`checks.code.${finding.code}`)
                      ? t(`checks.code.${finding.code}`)
                      : finding.code}
                    {finding.path === null ? '' : ` (${finding.path})`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      <form
        noValidate
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) void onSave();
        }}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section
            data-pane="write"
            aria-label={t('tab.write')}
            className={`mx-auto w-full max-w-3xl flex-col gap-4 ${pane === 'write' ? 'flex' : 'hidden md:flex'}`}
          >
            <div data-field="title" className="contents">
              <TextField
                label={t('field.title')}
                value={draft.title}
                maxLength={LIMITS.title}
                disabled={disabled}
                error={reason('content.title') === undefined ? undefined : t('field.invalid')}
                onChange={(event) => set({ title: event.target.value })}
              />
            </div>
            <div data-field="excerpt" className="contents">
              <TextAreaField
                label={t('field.excerpt')}
                help={t('field.excerpt-help')}
                value={draft.excerpt}
                rows={2}
                maxLength={LIMITS.excerpt}
                disabled={disabled}
                counter={`${draft.excerpt.length} / ${LIMITS.excerpt}`}
                onChange={(event) => set({ excerpt: event.target.value })}
              />
            </div>
            <BlockEditor
              blocks={draft.blocks}
              disabled={disabled}
              reasonAt={reason}
              canUpload={canUploadMedia}
              csrfToken={csrfToken}
              onChange={(blocks) => set({ blocks })}
              offered={NEW_BLOCK_TYPES.filter(
                (type) =>
                  (type !== 'product_cards' || canPickProducts) &&
                  (type !== 'seller_card' || canPickStores),
              )}
              sellerField={(block, setBlock, error) => (
                <StorePickerField
                  label={t('block.seller')}
                  help={t('block.seller-help')}
                  error={error}
                  ids={block.sellerId === '' ? [] : [block.sellerId]}
                  max={1}
                  ordered={false}
                  disabled={disabled}
                  csrfToken={csrfToken}
                  onChange={(ids) => setBlock({ ...block, sellerId: ids[0] ?? '' })}
                />
              )}
            />
          </section>
          <aside
            aria-label={t('side.label')}
            // Below the shell bar and the editor bar; a long Post tab scrolls inside the column.
            className={`flex-col gap-4 lg:sticky lg:top-[calc(var(--mp-size-topbar)+5rem)] lg:max-h-[calc(100dvh-var(--mp-size-topbar)-6rem-var(--mp-savebar-offset,0px))] lg:scroll-py-24 lg:self-start lg:overflow-y-auto ${pane === 'write' ? 'hidden md:flex' : 'flex'}`}
          >
            <div className="hidden md:block">
              <Tabs
                label={t('side.label')}
                items={sideTabs}
                activeId={side}
                panelId={SIDE_PANEL}
                onSelect={(id) => setPane(id as Pane)}
              />
            </div>
            <div
              id={SIDE_PANEL}
              role="tabpanel"
              aria-labelledby={tabIdOf(SIDE_PANEL, side)}
              className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4"
            >
              <div data-pane="post" hidden={side !== 'post'} className="flex flex-col gap-4">
                <p className="text-sm text-fg-muted">
                  {t('side.type')}: {tc(`kind.${post.kind}`)}
                </p>
                <div data-field="category" className="contents">
                  <Select
                    label={t('field.category')}
                    value={draft.categoryId}
                    disabled={disabled}
                    options={[{ value: '', label: t('field.none') }, ...categories]}
                    error={
                      reason('content.categoryId') === undefined ? undefined : t('field.invalid')
                    }
                    onChange={(event) => set({ categoryId: event.target.value })}
                  />
                </div>
                <TagCombobox
                  search={searchTags}
                  value={draft.tagIds}
                  max={LIMITS.tags}
                  disabled={disabled}
                  onChange={(tagIds) => set({ tagIds })}
                  onCreate={canCreateTag ? createTag : undefined}
                />
                <div data-field="cover" className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{t('side.cover')}</h3>
                  <ImageChooser
                    imageId={draft.coverImageId}
                    onChange={(coverImageId) => set({ coverImageId })}
                    disabled={disabled}
                    canUpload={canUploadMedia}
                    csrfToken={csrfToken}
                    error={
                      reason('content.coverImageId') === 'not-found'
                        ? t('field.cover-not-found')
                        : undefined
                    }
                    name={t('side.cover')}
                    altEmpty={draft.coverAlt.trim() === ''}
                    focusAlt={focusCoverAlt}
                  />
                  <div ref={altBox}>
                    <TextField
                      label={t('field.cover-alt')}
                      help={draft.coverImageId === '' ? undefined : t('field.cover-alt-help')}
                      required={draft.coverImageId !== ''}
                      error={
                        coverNeedsAlt(draft) && (altTouched || attempted)
                          ? t('field.cover-alt-missing')
                          : undefined
                      }
                      value={draft.coverAlt}
                      maxLength={LIMITS.coverAlt}
                      disabled={disabled}
                      onBlur={() => setAltTouched(true)}
                      onChange={(event) => set({ coverAlt: event.target.value })}
                    />
                  </div>
                </div>
                <TextField
                  label={t('field.slug')}
                  help={t('field.slug-help')}
                  value={draft.slug}
                  disabled={disabled}
                  error={
                    reason('slug') === undefined
                      ? undefined
                      : t(
                          problem?.key === 'blog.editor.error.slug-taken'
                            ? 'field.slug-taken'
                            : 'field.invalid',
                        )
                  }
                  onChange={(event) => set({ slug: event.target.value })}
                />
                {post.ownerType === 'platform' ? (
                  <TextField
                    label={t('field.author')}
                    optionalLabel={t('optional')}
                    help={t('field.author-help')}
                    value={draft.authorDisplay}
                    maxLength={LIMITS.authorDisplay}
                    disabled={disabled}
                    error={
                      reason('content.authorDisplay') === undefined ? undefined : t('field.invalid')
                    }
                    onChange={(event) => set({ authorDisplay: event.target.value })}
                  />
                ) : null}
                {post.kind === 'event' ? (
                  <div data-field="event" className="contents">
                    <EventDetailsCard
                      form={draft.event ?? blankEvent(zone)}
                      disabled={disabled}
                      problem={problem}
                      onChange={(event) => set({ event })}
                    />
                  </div>
                ) : null}
                {post.kind === 'event' && post.live !== null ? (
                  <EventStatusCard
                    key={`${post.live.id}-${liveStatus.status}-${liveStatus.message}`}
                    postId={postId}
                    event={post.live.content.event}
                    canEdit={canEdit && post.status !== 'archived'}
                    csrfToken={csrfToken}
                    onChanged={() => void refreshLive()}
                  />
                ) : null}
                <BeforeReview
                  checks={liveChecks}
                  dirty={dirty}
                  words={counted.words}
                  minutes={counted.minutes}
                  onGo={goToPath}
                />
              </div>
              <div data-pane="seo" hidden={side !== 'seo'}>
                <SeoTab
                  draft={draft}
                  disabled={disabled}
                  onChange={set}
                  invalid={(path) => reason(path) !== undefined}
                />
              </div>
              <div data-pane="links" hidden={side !== 'links'}>
                {side === 'links' ? (
                  <LinksTab
                    links={draft.links}
                    blocks={draft.blocks}
                    disabled={disabled}
                    can={{
                      product: canPickProducts,
                      brand: canPickBrands,
                      seller: canPickStores,
                      category: canPickCategories,
                    }}
                    csrfToken={csrfToken}
                    onChange={(links) => set({ links })}
                  />
                ) : null}
              </div>
              <div data-pane="history" hidden={side !== 'history'}>
                {side === 'history' ? (
                  <HistoryTab versions={post.versions ?? []} accountId={accountId} zone={zone} />
                ) : null}
              </div>
            </div>
          </aside>
        </div>
        {saveBarShown ? (
          <FormSaveBar
            dirty={dirty}
            saving={busy === 'save'}
            saveLabel={t('save')}
            aboveBottomBar
            onDiscard={() => {
              // Discarding during a submit or a check would change the draft under it.
              if (busy !== null) return;
              if (saved !== null) setDraft(saved);
              setProblem(null);
              setAttempted(false);
              setAltTouched(false);
            }}
          />
        ) : null}
      </form>
      <nav
        aria-label={t('phone-tabs')}
        className="fixed inset-x-0 bottom-0 z-20 flex h-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden"
      >
        {phoneTabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={pane === tab.id}
            onClick={() => {
              setPane(tab.id);
              window.scrollTo({ top: 0 });
            }}
            className={`flex min-h-11 flex-1 items-center justify-center border-t-2 text-sm focus-visible:outline-2 focus-visible:outline-focus ${pane === tab.id ? 'border-accent font-medium text-fg' : 'border-transparent text-fg-muted'}`}
          >
            {tab.label}
            {'tone' in tab ? (
              <>
                <span aria-hidden="true" className="ms-1 size-2 rounded-full bg-critical-solid" />
                <span className="sr-only">{tab.srHint}</span>
              </>
            ) : null}
          </button>
        ))}
      </nav>
      {leaveGuard}
    </div>
  );
}
