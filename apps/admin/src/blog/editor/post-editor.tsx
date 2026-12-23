'use client';

import {
  Badge,
  Banner,
  BackLink,
  Button,
  LinkButton,
  LoadError,
  Select,
  Tabs,
  TextAreaField,
  TextField,
  tabIdOf,
  toast,
  FormSkeleton,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { callApi } from '../../api/client.ts';
import { API_BLOG_POSTS, API_BLOG_TAXONOMY, BLOG_PATH, postPath } from '../types.ts';
import { categoryChoices } from './category-options.ts';
import { BlockEditor } from './block-editor.tsx';
import { EventDetailsCard, EventStatusCard } from './event-cards.tsx';
import { blankEvent, eventStatusOf } from './event-model.ts';
import { contentOf, coverNeedsAlt, draftOf, isDirty, type Draft } from './editor-model.ts';
import { ImageChooser } from './image-chooser.tsx';
import { SeoTab } from './seo-tab.tsx';
import { TagCombobox, type CreateTagResult } from './tag-combobox.tsx';
import { bodyIsFreshTemplate, templateBlocks, type TemplateId } from './templates.ts';
import { editorProblemOf, reasonFor, type EditorProblem } from './editor-errors.ts';
import { LIMITS, type ChecksBody, type Finding, type PostDetail, type Taxonomy } from './types.ts';

type Load = 'loading' | 'ready' | 'failed';
const LOCKED: readonly string[] = ['in_review', 'scheduled', 'archived'];
const SEVERITY_TONE = { error: 'critical', warning: 'attention', notice: 'info' } as const;
/** The panes of the editor: the text, and the side tabs. On a phone each is a screen of its own. */
type Pane = 'write' | 'post' | 'seo';
const SIDE_PANEL = 'post-editor-side';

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
 * then asks the backend, whose automatic checks may refuse and say why. The Links and History tabs
 * and autosave come with PR 3.3.
 */
export function PostEditor({
  postId,
  canEdit,
  canReview,
  canUploadMedia,
  canCreateTag = false,
  csrfToken,
  zone,
  start,
}: {
  readonly postId: string;
  readonly canEdit: boolean;
  readonly canReview: boolean;
  /** The session holds `blog.media.edit`: the picture picker offers Upload. */
  readonly canUploadMedia: boolean;
  /**
   * The session may create a tag from the editor. Today that is `blog.taxonomy.edit`; with the
   * tags API of PR 1.2 every writer holding `blog.post.edit` may (john, Q2).
   */
  readonly canCreateTag?: boolean;
  readonly csrfToken: string;
  /** The Market's zone, the default of an event's time zone. */
  readonly zone: string;
  /** The template the new post started from (`?start=`), whose empty blocks are laid out once. */
  readonly start?: TemplateId | undefined;
}) {
  const t = useTranslations('blog.editor');
  const tr = useTranslations('route');
  const tc = useTranslations('blog');
  const tt = useTranslations('blog.editor.template');
  const locale = useLocale();
  const [pane, setPane] = useState<Pane>('write');
  /** The template is laid out on the first read only. */
  const seeded = useRef(false);
  const [load, setLoad] = useState<Load>('loading');
  const [post, setPost] = useState<PostDetail | null>(null);
  const [taxonomy, setTaxonomy] = useState<Taxonomy | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saved, setSaved] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<'save' | 'submit' | 'checks' | null>(null);
  const [problem, setProblem] = useState<EditorProblem | null>(null);
  const [findings, setFindings] = useState<readonly Finding[] | null>(null);
  const working = useRef(false);
  const altBox = useRef<HTMLDivElement>(null);
  // The cover alt text is asked for after the person leaves the field or tries to save.
  const [altTouched, setAltTouched] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const focusCoverAlt = useCallback(() => altBox.current?.querySelector('input')?.focus(), []);

  const apply = useCallback(
    (detail: PostDetail) => {
      const version = detail.open ?? detail.live;
      setPost(detail);
      if (version !== null) {
        const next = draftOf(version.content, detail.slug, zone);
        const fresh =
          !seeded.current &&
          start !== undefined &&
          detail.open !== null &&
          bodyIsFreshTemplate(start, detail.open.content.body, (key) => tt(key));
        seeded.current = true;
        // The template's empty blocks are never saved, so the draft stays clean.
        setDraft(fresh ? { ...next, blocks: templateBlocks(start, (key) => tt(key)) } : next);
        setSaved(next);
        if (start !== undefined && typeof window !== 'undefined') {
          // A reload opens the post as saved, without the template's hints.
          window.history.replaceState(window.history.state, '', postPath(detail.id));
        }
      }
    },
    [zone, start, tt],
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
  }, [postId, apply]);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  const dirty = draft !== null && saved !== null && isDirty(draft, saved);
  // Leaving with unsaved text asks first (the dialog the settings pages use), for a link in the
  // panel as well as for closing or reloading the tab.
  const leaveGuard = useEditorLeaveGuard(dirty, t('title'));

  const locked = post === null || LOCKED.includes(post.status);
  const reason = (path: string) => reasonFor(problem, path);
  const categories = useMemo(
    () => (taxonomy === null ? [] : categoryChoices(taxonomy.categories, locale)),
    [taxonomy, locale],
  );

  /** Creates a tag from the editor and adds it to the list the picker shows. */
  async function createTag(name: string): Promise<CreateTagResult> {
    const result = await callApi<{ id: string; slug: string; name: string }>(
      'POST',
      `${API_BLOG_TAXONOMY}/tags`,
      { name },
      csrfToken,
    );
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      return { ok: false, reason: tagRefusal(result.failure.code, result.failure.status) };
    }
    const tag = result.body;
    setTaxonomy((current) =>
      current === null ? current : { ...current, tags: [...current.tags, tag] },
    );
    toast.success(t('tags.created', { name: tag.name }));
    return { ok: true, tag };
  }

  /** Reads the post again for what is live, leaving the working copy as it is. */
  async function refreshLive() {
    const one = await callApi<PostDetail>('GET', `${API_BLOG_POSTS}/${postId}`);
    if (one.ok) setPost(one.body);
  }

  /** Writes the draft; true when it is saved. */
  async function save(): Promise<boolean> {
    if (draft === null || post === null) return false;
    const result = await callApi<PostDetail>(
      'PUT',
      `${API_BLOG_POSTS}/${postId}/draft`,
      { content: contentOf(draft), slug: draft.slug.trim() },
      csrfToken,
    );
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return false;
      }
      const next = editorProblemOf(result.failure);
      setProblem(next);
      if (next.reload) void fetchAll();
      return false;
    }
    setProblem(null);
    apply(result.body);
    return true;
  }

  async function onSave() {
    if (working.current) return;
    setAttempted(true);
    working.current = true;
    setBusy('save');
    setFindings(null);
    const ok = await save();
    working.current = false;
    setBusy(null);
    if (ok) toast.success(t('saved-toast'));
  }

  async function onSubmit() {
    if (working.current || post === null) return;
    setAttempted(true);
    working.current = true;
    setBusy('submit');
    setFindings(null);
    const ok = !dirty || (await save());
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
  const side: Exclude<Pane, 'write'> = pane === 'seo' ? 'seo' : 'post';
  const sideTabs = [
    { id: 'post', label: t('tab.post') },
    { id: 'seo', label: t('tab.seo') },
  ];
  const phoneTabs: readonly { readonly id: Pane; readonly label: string }[] = [
    { id: 'write', label: t('tab.write') },
    ...sideTabs.map((tab) => ({ id: tab.id as Pane, label: tab.label })),
  ];
  const saveBarShown = !(disabled && busy === null);

  return (
    <div className="flex flex-col gap-4 pb-[calc(var(--mp-size-bottom-bar)+env(safe-area-inset-bottom))] md:pb-0">
      <header
        aria-label={t('top-bar')}
        className="sticky top-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 border-b border-line bg-page px-1 py-2"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <BackLink href={BLOG_PATH} label={t('back')} />
          <Badge tone={post.status === 'published' ? 'success' : 'neutral'}>
            {tc(`state.${post.status}`)}
          </Badge>
          <span className="hidden text-sm text-fg-muted sm:inline">
            {version === null ? '' : t('version', { n: version.versionNo })}
          </span>
          <span role="status" className="text-sm text-fg-muted">
            {/* While something is unsaved the save bar says so. */}
            {dirty ? '' : t('all-saved')}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {canReview ? (
            <Button
              variant="secondary"
              loading={busy === 'checks'}
              disabled={disabled || post.open === null || dirty}
              onClick={() => void onChecks()}
            >
              {t('run-checks')}
            </Button>
          ) : null}
          <Button
            loading={busy === 'submit'}
            disabled={disabled || (post.open === null && !dirty)}
            onClick={() => void onSubmit()}
          >
            {t('submit')}
          </Button>
        </div>
      </header>
      {canReview && post.status === 'in_review' ? (
        <Banner tone="info">
          <LinkButton variant="secondary" href={`${postPath(postId)}/review`}>
            {t('go-review')}
          </LinkButton>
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
            aria-label={t('tab.write')}
            className={`mx-auto w-full max-w-3xl flex-col gap-4 ${pane === 'write' ? 'flex' : 'hidden md:flex'}`}
          >
            <TextField
              label={t('field.title')}
              value={draft.title}
              maxLength={LIMITS.title}
              disabled={disabled}
              error={reason('content.title') === undefined ? undefined : t('field.invalid')}
              onChange={(event) => set({ title: event.target.value })}
            />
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
            <BlockEditor
              blocks={draft.blocks}
              disabled={disabled}
              reasonAt={reason}
              canUpload={canUploadMedia}
              csrfToken={csrfToken}
              onChange={(blocks) => set({ blocks })}
            />
          </section>
          <aside
            aria-label={t('side.label')}
            className={`flex-col gap-4 lg:sticky lg:top-16 lg:self-start ${pane === 'write' ? 'hidden md:flex' : 'flex'}`}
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
              <div hidden={side !== 'post'} className="flex flex-col gap-4">
                <p className="text-sm text-fg-muted">
                  {t('side.type')}: {tc(`kind.${post.kind}`)}
                </p>
                <Select
                  label={t('field.category')}
                  value={draft.categoryId}
                  disabled={disabled}
                  options={[{ value: '', label: t('field.none') }, ...categories]}
                  onChange={(event) => set({ categoryId: event.target.value })}
                />
                <TagCombobox
                  tags={taxonomy.tags}
                  value={draft.tagIds}
                  max={LIMITS.tags}
                  disabled={disabled}
                  onChange={(tagIds) => set({ tagIds })}
                  onCreate={canCreateTag ? createTag : undefined}
                />
                <div className="flex flex-col gap-2">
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
                    onChange={(event) => set({ authorDisplay: event.target.value })}
                  />
                ) : null}
                {post.kind === 'event' ? (
                  <EventDetailsCard
                    form={draft.event ?? blankEvent(zone)}
                    disabled={disabled}
                    problem={problem}
                    onChange={(event) => set({ event })}
                  />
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
              </div>
              <div hidden={side !== 'seo'}>
                <SeoTab draft={draft} disabled={disabled} onChange={set} />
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
          </button>
        ))}
      </nav>
      {leaveGuard}
    </div>
  );
}
