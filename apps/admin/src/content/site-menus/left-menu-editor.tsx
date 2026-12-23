'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  Menu,
  PageHeader,
  PreviewModal,
  SegmentedControl,
  SwitchRow,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { formatInstantInZone } from '../../shared/format.ts';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import { AddItemsDialog } from '../mega-menus/add-items-dialog.tsx';
import type { MenuErrors } from '../mega-menus/menu-document.ts';
import { statusNote, type MenuTools } from '../mega-menus/menu-tools.ts';
import { useMenuFacts } from '../mega-menus/use-menu-facts.ts';
import {
  SHOW_MORE_ROW,
  asMenuDocument,
  changesOf,
  cleaned,
  defaultsCopy,
  itemOf,
  linkLimitsOf,
  mapProblems,
  movedBy,
  newLink,
  reordered,
  rowIdsOf,
  sameLeftMenu,
  validate,
  withLine,
  withItemAt,
  withUsualLinks,
  withoutItem,
} from './left-menu-document.ts';
import { LeftMenuPreview, shownOf, type PreviewDevice } from './left-menu-preview.tsx';
import { LinkForm } from './link-form.tsx';
import { SITE_MENU_PAGES, siteNameOf } from './site-menu-pages.ts';
import {
  SITE_MENUS_PATH,
  siteMenuApiPath,
  type LeftMenuDocument,
  type LeftMenuView,
  type SiteMenuGates,
  type SiteMenuLink,
  type SiteMenuStatus,
  type SiteMenuVersion,
} from './site-menu-types.ts';

type Dialogue =
  'publish' | 'versions' | 'add' | 'reset' | { readonly restore: SiteMenuVersion } | null;

/** The codes that mean the menu changed under the admin: the page is read again. */
const STALE_CODES: ReadonlySet<string> = new Set([
  'storefront.conflict',
  'storefront.version-not-found',
]);

export function SiteMenuStatusBadges({ status }: { readonly status: SiteMenuStatus }) {
  const t = useTranslations('content.site-menus.state');
  return (
    <>
      <Badge tone={status === 'published' || status === 'changed' ? 'success' : 'neutral'}>
        {t(status === 'changed' ? 'published' : status)}
      </Badge>
      {status === 'changed' ? <Badge tone="attention">{t('changed')}</Badge> : null}
    </>
  );
}

/**
 * CMS › Menus › Left menu (design v7, section 6): the items in one column, the open item's form
 * beside it and a live preview of the unsaved draft. Save draft keeps the working copy; buyers see
 * it only after a publish, as with the footer and the mega menus. Without the edit key everything
 * is shown, not changed.
 */
export function LeftMenuEditor({
  view: initial,
  gates,
  csrfToken,
  zone,
  megaMenusLink,
}: {
  readonly view: LeftMenuView;
  readonly gates: SiteMenuGates;
  readonly csrfToken: string;
  readonly zone: string;
  /** The admin may open CMS › Mega menus: the line at the top links to it. */
  readonly megaMenusLink: boolean;
}) {
  const t = useTranslations('content.site-menus');
  const tm = useTranslations('content.mega-menus');
  const router = useRouter();
  const command = useDocumentCommand<LeftMenuView>(csrfToken);
  const [view, setView] = useState(initial);
  const baseline = view.draft.document;
  const [draft, setDraft] = useState<LeftMenuDocument>(baseline);
  const [errors, setErrors] = useState<MenuErrors>({});
  const [dialog, setDialog] = useState<Dialogue>(null);
  const [device, setDevice] = useState<PreviewDevice>('desktop');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [current, setCurrent] = useState<string | null>(baseline.items[0]?.id ?? null);
  const list = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  // The item's form is below the list on a narrow screen: opening an item goes there.
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (visit === 0 || !window.matchMedia('(max-width: 899px)').matches) return;
    form.current?.scrollIntoView({ block: 'start' });
    form.current?.focus({ preventScroll: true });
  }, [visit]);

  const { limits } = view.choices;
  const { canEdit, canPublish } = gates;
  const facts = useMenuFacts(
    asMenuDocument(draft),
    {
      draft: { document: asMenuDocument(baseline), changedAt: '', changedBy: null },
      linkStatus: view.linkStatus,
    },
    canEdit,
    SITE_MENU_PAGES,
  );
  const dirty = !sameLeftMenu(draft, baseline);
  const leave = useEditorLeaveGuard(dirty, t('left.title'));
  const { problem } = command;
  const stale = problem !== null && STALE_CODES.has(problem.code);
  const tools: MenuTools = {
    facts,
    limits: linkLimitsOf(limits),
    room: Math.max(0, limits.leftItems - draft.items.length),
    disabled: !canEdit || command.pending,
    pictureUrl: () => '',
    upload: null,
    pages: SITE_MENU_PAGES,
  };
  /** The name buyers get with no label of its own, or null while it is not known. */
  const liveNameOf = (link: SiteMenuLink): string | null => {
    const known = facts.of(link.target);
    return siteNameOf(link.target) ?? (known.named ? known.name : null);
  };
  const nameOf = (link: SiteMenuLink): string =>
    link.label?.trim() || liveNameOf(link) || facts.of(link.target).name;
  const index = draft.items.findIndex((entry) => entry.id === current);
  const item = draft.items[index];

  const change = (next: LeftMenuDocument) => {
    setDraft(next);
    setErrors({});
  };
  const open = (id: string | null) => setCurrent(id);
  const refuse = (found: MenuErrors) => {
    setErrors(found);
    const first = Object.keys(found)
      .map(itemOf)
      .find((at) => at !== null);
    const wrong = first === undefined || first === null ? undefined : draft.items[first];
    if (wrong !== undefined) {
      setCurrent(wrong.id);
      setVisit((n) => n + 1);
    }
  };
  function adopt(next: LeftMenuView) {
    setView(next);
    setDraft(next.draft.document);
    setErrors({});
    const items = next.draft.document.items;
    if (!items.some((entry) => entry.id === current)) open(items[0]?.id ?? null);
  }

  async function save() {
    command.reset();
    const document = cleaned(draft);
    const found = validate(document, limits);
    if (Object.keys(found).length > 0) {
      refuse(found);
      return;
    }
    const result = await command.run('PUT', `${siteMenuApiPath('left')}/draft`, {
      expectedVersion: view.version,
      document,
    });
    if (result === null) return;
    if (!result.ok) {
      if (result.problem.code === 'validation.failed') refuse(mapProblems(result.problem.fields));
      return;
    }
    adopt(result.view);
    toast.success(t('saved'));
  }

  async function send(path: string, body: Record<string, unknown>, done: string) {
    const result = await command.run('POST', `${siteMenuApiPath('left')}/${path}`, {
      expectedVersion: view.version,
      ...body,
    });
    if (result === null || !result.ok) return;
    adopt(result.view);
    toast.success(done);
    setDialog(null);
  }

  const show = (next: Dialogue) => {
    command.reset();
    setDialog(next);
  };
  const close = () => show(null);

  const remove = (id: string) => {
    const before = draft;
    const at = before.items.findIndex((entry) => entry.id === id);
    const removed = before.items[at];
    if (removed === undefined) return;
    const next = withoutItem(before, id);
    change(next);
    open((next.items[at] ?? next.items[at - 1])?.id ?? null);
    list.current?.focus();
    const aboveLine = before.showMoreAfter !== null && at < before.showMoreAfter;
    // Undo puts the link back into the draft as it is then, not the draft of before: a change made
    // since is kept.
    toast.success(t('item.removed', { name: nameOf(removed) }), {
      action: {
        label: t('item.undo'),
        onClick: () => {
          setDraft((now) => withItemAt(now, removed, at, aboveLine));
          setErrors({});
          open(id);
        },
      },
    });
  };

  const blocker = !view.open
    ? t('publish.not-open')
    : dirty
      ? t('publish.save-first')
      : !view.hasDraftChanges
        ? t('publish.nothing')
        : null;
  const rows = rowIdsOf(draft);
  const preview = (where: PreviewDevice) => (
    <LeftMenuPreview device={where} document={draft} facts={facts} nameOf={nameOf} />
  );

  return (
    <div className="flex flex-col gap-4">
      {leave}
      <div>
        <BackLink href={SITE_MENUS_PATH} label={t('back')} />
        <PageHeader
          title={t('left.title')}
          badges={<SiteMenuStatusBadges status={view.status} />}
          actions={
            <>
              <Button
                variant="secondary"
                className="max-sm:px-2.5 min-[900px]:hidden"
                onClick={() => setPreviewOpen(true)}
              >
                {t('preview.open')}
              </Button>
              <Button
                variant="secondary"
                className="max-sm:px-2.5"
                onClick={() => show('versions')}
              >
                {t('versions.title')}
              </Button>
              {canEdit ? (
                <Menu
                  label={t('more')}
                  items={[
                    {
                      id: 'usual',
                      label: t('usual.action'),
                      disabled: tools.disabled || tools.room === 0,
                      ...(tools.room === 0 ? { reason: t('full', { max: limits.leftItems }) } : {}),
                      onSelect: () => {
                        const { document, added } = withUsualLinks(
                          draft,
                          view.defaults,
                          limits.leftItems,
                        );
                        change(document);
                        toast.success(t('usual.done', { count: added }));
                      },
                    },
                    {
                      id: 'reset',
                      label: t('reset.action'),
                      disabled: tools.disabled,
                      onSelect: () => show('reset'),
                    },
                  ]}
                />
              ) : null}
              {canPublish ? (
                <Button
                  className="max-sm:px-2.5"
                  softDisabled={blocker !== null}
                  disabled={command.pending}
                  aria-describedby={blocker === null ? undefined : 'left-publish-hint'}
                  onClick={() => {
                    if (blocker === null) show('publish');
                  }}
                >
                  {t('publish.action')}
                </Button>
              ) : null}
            </>
          }
        />
        {canPublish && blocker !== null ? (
          <p id="left-publish-hint" className="m-0 mt-1 text-end text-sm text-fg-muted">
            {blocker}
          </p>
        ) : null}
      </div>
      <p className="m-0 text-sm text-fg-muted">
        {megaMenusLink
          ? t.rich('mega-line', {
              link: (chunks) => (
                <Link className="text-link underline" href="/content/mega-menus">
                  {chunks}
                </Link>
              ),
            })
          : t('mega-line-plain')}
      </p>
      {view.open ? null : <Banner tone="info">{t('left.not-open')}</Banner>}
      {canEdit ? null : <Banner tone="info">{t('read-only')}</Banner>}
      {problem !== null && dialog === null && problem.code !== 'validation.failed' ? (
        <Banner tone="critical">
          {problemText(problem, t)}
          {stale ? (
            <>
              {' '}
              <Button variant="link" onClick={() => router.refresh()}>
                {t('reload')}
              </Button>
            </>
          ) : null}
        </Banner>
      ) : null}
      {Object.keys(errors).length === 0 ? null : (
        <Banner tone="critical">{t('error.fields')}</Banner>
      )}
      <BlockedWordsWarning
        places={view.blockedFields.map((path) => {
          const at = itemOf(path);
          const link = at === null ? undefined : baseline.items[at];
          return link === undefined ? t('left.title') : nameOf(link);
        })}
      />
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)] min-[1400px]:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)_16rem]">
          <Card title={t('items.title', { count: draft.items.length, max: limits.leftItems })}>
            <div ref={list} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
              <FixedRow label={t('items.browse')} />
              {draft.items.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('items.empty')}</p>
              ) : (
                <PickedList
                  ordered
                  detailed
                  compact
                  removable={false}
                  disabled={tools.disabled}
                  emptyFocus={list}
                  current={current}
                  onOpen={(id) => {
                    if (id === SHOW_MORE_ROW) return;
                    open(id);
                    setVisit((n) => n + 1);
                  }}
                  rows={rows.map((id) => {
                    if (id === SHOW_MORE_ROW) {
                      return {
                        value: id,
                        label: t('items.show-more'),
                        description: t('items.show-more-help'),
                      };
                    }
                    const link = draft.items.find((entry) => entry.id === id)!;
                    const note = link.shown
                      ? statusNote(tm, facts.statusOf(link.id, link.target))
                      : t('items.hidden');
                    return {
                      value: id,
                      label: nameOf(link),
                      description: facts.of(link.target).detail,
                      ...(note === null ? {} : { note }),
                    };
                  })}
                  onChange={(ids) => change(reordered(draft, ids))}
                />
              )}
              <FixedRow label={t('items.account')} />
              <SwitchRow
                label={t('items.line')}
                help={t('items.line-help')}
                checked={draft.showMoreAfter !== null}
                disabled={tools.disabled || draft.items.length < 2}
                onCheckedChange={(on) => change(withLine(draft, on))}
              />
              {canEdit ? (
                <div>
                  <Button
                    variant="secondary"
                    disabled={tools.disabled || tools.room === 0}
                    onClick={() => show('add')}
                  >
                    {t('add.open')}
                  </Button>
                  {tools.room === 0 ? (
                    <p className="m-0 mt-1 text-sm text-fg-muted">
                      {t('full', { max: limits.leftItems })}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          </Card>
          {item === undefined ? (
            <p className="m-0 text-sm text-fg-muted">{t('items.choose')}</p>
          ) : (
            <div ref={form} tabIndex={-1} className="min-w-0 scroll-mt-20 outline-none">
              <LinkForm
                key={item.id}
                link={item}
                liveName={liveNameOf(item)}
                labelMax={limits.label}
                tools={tools}
                first={rows[0] === item.id}
                last={rows.at(-1) === item.id}
                errorAt={(field) => errors[`items[${index}].${field}`]}
                onChange={(next) =>
                  change({
                    ...draft,
                    items: draft.items.map((entry) => (entry.id === item.id ? next : entry)),
                  })
                }
                onMove={(by) => change(movedBy(draft, item.id, by))}
                onRemove={() => remove(item.id)}
              />
            </div>
          )}
          <section
            aria-label={t('preview.title')}
            className="hidden min-w-0 flex-col gap-3 min-[900px]:col-span-2 min-[900px]:flex min-[1400px]:col-span-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="m-0 text-base font-semibold">{t('preview.title')}</h2>
              <SegmentedControl
                label={t('preview.device')}
                value={device}
                options={[
                  { value: 'desktop', label: t('preview.desktop') },
                  { value: 'mobile', label: t('preview.mobile') },
                ]}
                onChange={(next) => setDevice(next as PreviewDevice)}
              />
            </div>
            {preview(device)}
            <p className="m-0 text-xs text-fg-muted">{t('preview.note')}</p>
          </section>
        </div>
        {canEdit ? (
          <FormSaveBar
            dirty={dirty}
            saving={command.pending && dialog === null}
            saveLabel={t('save')}
            note={t('draft-note')}
            onDiscard={() => {
              change(baseline);
              if (!baseline.items.some((entry) => entry.id === current)) {
                open(baseline.items[0]?.id ?? null);
              }
              command.reset();
            }}
          />
        ) : null}
      </form>
      <PreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={t('preview.title')}
        unsavedNote={t('preview.note')}
        labels={{
          desktop: t('preview.desktop'),
          mobile: t('preview.mobile'),
          device: t('preview.device'),
          close: t('close'),
        }}
      >
        {(where) => preview(where)}
      </PreviewModal>
      {dialog === 'add' ? (
        <AddItemsDialog
          room={tools.room}
          labelMax={limits.label}
          tools={tools}
          onClose={close}
          onAdd={(entries) => {
            const added: SiteMenuLink[] = [];
            for (const { target, label } of entries) {
              if (target !== null) added.push(newLink(target, label, [...draft.items, ...added]));
            }
            change({ ...draft, items: [...draft.items, ...added] });
            open(added[0]?.id ?? current);
            close();
          }}
        />
      ) : null}
      {dialog === 'reset' ? (
        <Dialog
          open
          title={t('reset.title')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button
                onClick={() => {
                  const next = defaultsCopy(view.defaults);
                  change(next);
                  open(next.items[0]?.id ?? null);
                  close();
                  toast.success(t('reset.done'));
                }}
              >
                {t('reset.confirm')}
              </Button>
            </>
          }
        >
          <p className="m-0">{t('reset.body')}</p>
        </Dialog>
      ) : null}
      {dialog === 'versions' ? (
        <Dialog
          open
          title={t('versions.title')}
          onClose={close}
          actions={
            <Button variant="secondary" onClick={close}>
              {t('close')}
            </Button>
          }
        >
          <Versions
            view={view}
            zone={zone}
            canRestore={canEdit && view.open}
            blocked={dirty}
            onRestore={(restore) => show({ restore })}
          />
        </Dialog>
      ) : null}
      {dialog === 'publish' ? (
        <CommandDialog
          title={t('publish.title')}
          confirm={t('publish.action')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() => void send('publish', {}, t('publish.done'))}
        >
          <PublishSummary view={view} nameOf={nameOf} facts={facts} />
        </CommandDialog>
      ) : null}
      {dialog !== null && typeof dialog === 'object' ? (
        <CommandDialog
          title={t('versions.restore-title', { n: dialog.restore.version })}
          confirm={t('versions.restore')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() =>
            void send(
              'restore',
              { version: dialog.restore.version },
              t('versions.restored', { n: dialog.restore.version }),
            )
          }
        >
          <p className="m-0">{t('versions.restore-body')}</p>
        </CommandDialog>
      ) : null}
    </div>
  );
}

type SiteMenusTranslate = ReturnType<typeof useTranslations<'content.site-menus'>>;

function problemText(problem: DocumentProblem, t: SiteMenusTranslate): string {
  if (problem.status === 403) return t('refused.denied');
  if (problem.status === 413) return t('refused.too-large');
  switch (problem.code) {
    case 'storefront.conflict':
      return t('refused.conflict');
    case 'storefront.version-not-found':
      return t('refused.version-gone');
    case 'storefront.nothing-to-publish':
      return t('publish.nothing');
    case 'storefront.site-menu-not-open':
      return t('left.not-open');
    case 'network':
      return t('refused.network');
    default:
      return t('refused.other');
  }
}

/** A row the site draws itself, around the admin's items. */
function FixedRow({ label }: { readonly label: string }) {
  const t = useTranslations('content.site-menus.items');
  return (
    <p className="m-0 flex items-center justify-between gap-2 rounded-md border border-dashed border-line px-3 py-2 text-sm">
      <span>{label}</span>
      <Badge tone="neutral">{t('fixed')}</Badge>
    </p>
  );
}

/** One command in a dialog: the refusal, and Reload in place of the verb when the menu moved on. */
function CommandDialog({
  title,
  confirm,
  pending,
  problem,
  onConfirm,
  onClose,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly pending: boolean;
  readonly problem: DocumentProblem | null;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations('content.site-menus');
  const router = useRouter();
  const cancel = useRef<HTMLButtonElement>(null);
  const stale = problem !== null && STALE_CODES.has(problem.code);
  return (
    <Dialog
      open
      title={title}
      onClose={onClose}
      initialFocus={cancel}
      actions={
        <>
          <Button ref={cancel} variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button
              onClick={() => {
                onClose();
                router.refresh();
              }}
            >
              {t('reload')}
            </Button>
          ) : (
            <Button loading={pending} onClick={onConfirm}>
              {confirm}
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        {problem === null || problem.code === 'validation.failed' ? null : (
          <Banner tone="critical">{problemText(problem, t)}</Banner>
        )}
        {children}
      </div>
    </Dialog>
  );
}

/** What the publish changes for buyers, by name, and a warning when no link would be live. */
function PublishSummary({
  view,
  nameOf,
  facts,
}: {
  readonly view: LeftMenuView;
  readonly nameOf: (link: SiteMenuLink) => string;
  readonly facts: Parameters<typeof shownOf>[1];
}) {
  const t = useTranslations('content.site-menus.publish');
  const before = view.published?.document ?? view.defaults;
  const after = view.draft.document;
  const changes = changesOf(before, after);
  const none = shownOf(after, facts, nameOf).above.length === 0;
  const parts = (['added', 'removed', 'changed'] as const).filter(
    (kind) => changes[kind].length > 0,
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">{t('body')}</p>
      {parts.length === 0 && !changes.reordered && !changes.line ? null : (
        <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
          {parts.map((kind) => (
            <li key={kind}>
              {t(kind, {
                count: changes[kind].length,
                names: changes[kind].map(nameOf).join(', '),
              })}
            </li>
          ))}
          {changes.reordered ? <li>{t('reordered')}</li> : null}
          {changes.line ? <li>{t('line')}</li> : null}
        </ul>
      )}
      {none ? <Banner tone="attention">{t('no-live')}</Banner> : null}
    </div>
  );
}

function Versions({
  view,
  zone,
  canRestore,
  blocked,
  onRestore,
}: {
  readonly view: LeftMenuView;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly blocked: boolean;
  readonly onRestore: (version: SiteMenuVersion) => void;
}) {
  const t = useTranslations('content.site-menus.versions');
  const locale = useLocale();
  if (view.versions.length === 0) return <p className="m-0 text-fg-muted">{t('empty')}</p>;
  const changesOfVersion = ({ changes }: SiteMenuVersion) =>
    [
      ...(['added', 'removed', 'changed'] as const)
        .filter((kind) => changes[kind] > 0)
        .map((kind) => t(kind, { count: changes[kind] })),
      ...(changes.reordered ? [t('reordered')] : []),
      ...(changes.settings ? [t('line')] : []),
    ].join(', ');
  return (
    <div className="flex flex-col gap-3">
      {blocked && canRestore ? (
        <p className="m-0 text-sm text-fg-muted">{t('save-first')}</p>
      ) : null}
      <ol aria-label={t('title')} className="m-0 flex list-none flex-col gap-3 p-0">
        {view.versions.map((version) => {
          const live = view.published?.version === version.version;
          return (
            <li key={version.version} className="flex items-center justify-between gap-4">
              <span className="flex min-w-0 flex-col">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{t('version', { n: version.version })}</span>
                  {live ? <Badge tone="success">{t('live')}</Badge> : null}
                  {version.restoredFrom === null ? null : (
                    <Badge tone="neutral">{t('restored-from', { n: version.restoredFrom })}</Badge>
                  )}
                </span>
                <span className="text-sm text-fg-muted">
                  {[
                    formatInstantInZone(version.publishedAt, locale, zone),
                    version.publishedBy?.displayName ?? '',
                    changesOfVersion(version),
                  ]
                    .filter((part) => part !== '')
                    .join(' · ')}
                </span>
              </span>
              {canRestore && !live ? (
                <Button
                  variant="secondary"
                  disabled={blocked}
                  aria-label={t('restore-version', { n: version.version })}
                  onClick={() => onRestore(version)}
                >
                  {t('restore')}
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
