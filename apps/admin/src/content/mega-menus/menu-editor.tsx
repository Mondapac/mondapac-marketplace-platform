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
  SWITCH_CHANGED_RING,
  Switch,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { formatInstantInZone } from '../../shared/format.ts';
import { listText, partsText } from '../../shared/intl.ts';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { useDocumentCommand } from '../document-command.ts';
import { AddItemsDialog } from './add-items-dialog.tsx';
import { columnTitle } from './columns-panel.tsx';
import { ItemForm } from './item-form.tsx';
import {
  ArchiveMenuDialog,
  CommandDialog,
  CreateMenuDialog,
  RenameMenuDialog,
  STALE_CODES,
  problemText,
} from './menu-dialogs.tsx';
import {
  byIds,
  cleaned,
  linkCount,
  mapProblems,
  newItem,
  patchById,
  placeOf,
  sameDocument,
  validate,
  type MenuErrors,
} from './menu-document.ts';
import { MenuPreview } from './menu-preview.tsx';
import { MenuTabs } from './menu-tabs.tsx';
import { nameOf, statusNote, type MenuTools, type MenuTranslate } from './menu-tools.ts';
import {
  MENUS_PATH,
  menuApiPath,
  type MenuDocument,
  type MenuGates,
  type MenuVersion,
  type MenuView,
} from './menu-types.ts';
import { MenuStatusBadges } from './menus-list.tsx';
import { useMenuFacts } from './use-menu-facts.ts';

type Dialogue =
  | 'publish'
  | 'versions'
  | 'rename'
  | 'copy'
  | 'archive'
  | 'add'
  | { readonly restore: MenuVersion }
  | null;

/** How close to the version limit the editor starts to say so. */
const VERSIONS_LEFT_WARNING = 50;

/**
 * One mega menu as a draft: the items of the bar on one side, the chosen item's label, link and
 * panel on the other. Save draft keeps the working copy; buyers see it only after a publish, as
 * with the footer. Without the edit key everything is shown, not changed.
 */
export function MenuEditor({
  view: initial,
  gates,
  csrfToken,
  zone,
  marketId,
}: {
  readonly view: MenuView;
  readonly gates: MenuGates;
  readonly csrfToken: string;
  readonly zone: string;
  readonly marketId: string;
}) {
  const t = useTranslations('content.mega-menus');
  const locale = useLocale();
  const router = useRouter();
  const command = useDocumentCommand<MenuView>(csrfToken);
  const [view, setView] = useState(initial);
  const baseline = view.draft.document;
  const [draft, setDraft] = useState<MenuDocument>(baseline);
  const [errors, setErrors] = useState<MenuErrors>({});
  const [dialog, setDialog] = useState<Dialogue>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [current, setCurrent] = useState<string | null>(baseline.items[0]?.id ?? null);
  const [column, setColumn] = useState<string | null>(null);
  const [uploaded] = useState(() => new Map<string, string>());
  const bar = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  // The item's form is below the bar on a narrow screen: opening an item goes there.
  const [visit, setVisit] = useState(0);
  useEffect(() => {
    if (visit === 0 || !window.matchMedia('(max-width: 899px)').matches) return;
    form.current?.scrollIntoView({ block: 'start' });
    form.current?.focus({ preventScroll: true });
  }, [visit]);

  const { limits } = view.choices;
  const { canEdit, canPublish } = gates;
  const facts = useMenuFacts(draft, view, canEdit);
  const dirty = !sameDocument(draft, baseline);
  const leave = useEditorLeaveGuard(dirty, view.name);
  const { problem } = command;
  const stale = problem !== null && STALE_CODES.has(problem.code);
  const count = linkCount(draft);
  const tools: MenuTools = {
    facts,
    limits,
    room: Math.max(0, limits.links - count),
    disabled: !canEdit || command.pending,
    pictureUrl: (ref) =>
      uploaded.get(ref) ??
      `/api/storefront/slide-images/${encodeURIComponent(marketId)}/${encodeURIComponent(ref)}/desktop-small`,
    upload: gates.canUpload
      ? { csrfToken, remember: (ref, preview) => void uploaded.set(ref, preview) }
      : null,
  };
  const item = draft.items.find((entry) => entry.id === current);
  const itemIndex = draft.items.findIndex((entry) => entry.id === current);

  const change = (next: MenuDocument) => {
    setDraft(next);
    setErrors({});
  };
  const open = (id: string | null) => {
    setCurrent(id);
    setColumn(null);
  };
  /** Opens the first item (and column) that has a problem, where its message shows. */
  const reveal = (document: MenuDocument, path: string) => {
    const place = placeOf(path);
    const wrong = place.item === null ? undefined : document.items[place.item];
    if (wrong === undefined) return;
    setCurrent(wrong.id);
    setVisit((n) => n + 1);
    const { panel } = wrong;
    setColumn(
      place.column !== null && (panel?.kind === 'columns' || panel?.kind === 'columns-banner')
        ? (panel.columns[place.column]?.id ?? null)
        : null,
    );
  };
  const refuse = (document: MenuDocument, found: MenuErrors) => {
    setErrors(found);
    const [first] = Object.keys(found);
    if (first !== undefined) reveal(document, first);
  };

  function adopt(next: MenuView) {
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
      refuse(document, found);
      return;
    }
    const result = await command.run('PUT', `${menuApiPath(view.id)}/draft`, {
      expectedVersion: view.version,
      document,
    });
    if (result === null) return;
    if (!result.ok) {
      if (result.problem.code === 'validation.failed') {
        refuse(document, mapProblems(result.problem.fields));
      }
      return;
    }
    adopt(result.view);
    toast.success(t('saved'));
  }

  async function send(path: string, body: Record<string, unknown>, done: string) {
    const result = await command.run('POST', `${menuApiPath(view.id)}/${path}`, {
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

  const blocker = dirty
    ? t('publish.save-first')
    : view.missing.length > 0
      ? t('publish.incomplete')
      : !view.hasDraftChanges
        ? t('publish.nothing')
        : null;
  const places = Object.entries(errors).map(([path, code]) => ({
    path,
    text: `${placeText(draft, path, tools, t, locale)}: ${code === 'too-long' ? t('error.too-long-short') : t(`error.${code}`)}`,
  }));
  const versionsLeft = limits.versions - view.version;

  return (
    <div className="flex flex-col gap-4">
      {leave}
      <div>
        <BackLink href={MENUS_PATH} label={t('back')} />
        <PageHeader
          title={view.name}
          badges={<MenuStatusBadges status={view.status} />}
          actions={
            <>
              {/* Narrower on a phone, so the four stay on one row. */}
              <Button
                variant="secondary"
                className="max-sm:px-2.5"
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
              {canEdit || canPublish ? (
                <Menu
                  label={t('more')}
                  items={[
                    ...(canEdit
                      ? [
                          { id: 'rename', label: t('list.rename'), onSelect: () => show('rename') },
                          {
                            id: 'copy',
                            label: t('list.copy'),
                            // A copy starts from the saved draft.
                            disabled: dirty,
                            ...(dirty ? { reason: t('save-first') } : {}),
                            onSelect: () => show('copy'),
                          },
                        ]
                      : []),
                    ...(canPublish
                      ? [
                          {
                            id: 'archive',
                            label: t('list.archive'),
                            tone: 'critical' as const,
                            disabled: dirty,
                            ...(dirty ? { reason: t('save-first') } : {}),
                            onSelect: () => show('archive'),
                          },
                        ]
                      : []),
                  ]}
                />
              ) : null}
              {canPublish ? (
                <Button
                  className="max-sm:px-2.5"
                  softDisabled={blocker !== null}
                  disabled={command.pending}
                  aria-describedby={blocker === null ? undefined : 'menu-publish-hint'}
                  title={blocker ?? undefined}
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
      </div>
      <MenuTabs menuId={view.id} active="items" />
      {canPublish && blocker !== null ? (
        <p id="menu-publish-hint" className="sr-only">
          {blocker}
        </p>
      ) : null}
      {canEdit ? null : <Banner tone="info">{t('read-only')}</Banner>}
      {canEdit && versionsLeft <= VERSIONS_LEFT_WARNING ? (
        <Banner tone="attention">
          {t('versions.almost-full', { left: Math.max(0, versionsLeft) })}
        </Banner>
      ) : null}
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
      {places.length === 0 ? null : (
        <Banner tone="critical" title={t('error.fields')}>
          <Places places={places} onOpen={(path) => reveal(draft, path)} />
        </Banner>
      )}
      {!dirty && view.missing.length > 0 && draft.items.length > 0 ? (
        <Banner tone="info" title={t('missing.title')}>
          <Places
            places={view.missing.map(({ path }) => ({
              path,
              text: `${placeText(baseline, path, tools, t, locale)}: ${missingText(path, limits.minTiles, t)}`,
            }))}
            onOpen={(path) => reveal(baseline, path)}
          />
        </Banner>
      ) : null}
      <BlockedWordsWarning
        places={view.blockedFields.map((path) => placeText(baseline, path, tools, t, locale))}
      />
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)]">
          <Card title={t('bar.title')}>
            <div ref={bar} tabIndex={-1} className="flex min-w-0 flex-col gap-3 outline-none">
              <p className="m-0 text-sm text-fg-muted">
                {t('bar.count', { count: draft.items.length, max: limits.items })}
                {' · '}
                {t('bar.links', { count, max: limits.links })}
              </p>
              {draft.items.length === 0 ? (
                <p className="m-0 text-sm text-fg-muted">{t('bar.empty')}</p>
              ) : (
                <PickedList
                  ordered
                  detailed
                  compact
                  removable={false}
                  disabled={tools.disabled}
                  emptyFocus={bar}
                  current={current}
                  onOpen={(id) => {
                    open(id);
                    setVisit((n) => n + 1);
                  }}
                  rows={draft.items.map((entry) => {
                    const status =
                      entry.target === null ? null : facts.statusOf(entry.id, entry.target);
                    const note = entry.shown ? statusNote(t, status) : t('bar.hidden');
                    return {
                      value: entry.id,
                      label: nameOf(entry, facts, t('item.unnamed')),
                      description: t(`panel.${entry.panel?.kind ?? 'none'}`),
                      ...(note === null ? {} : { note }),
                    };
                  })}
                  controls={(id) => {
                    const entry = draft.items.find((candidate) => candidate.id === id);
                    const before = baseline.items.find((candidate) => candidate.id === id);
                    if (entry === undefined) return null;
                    return (
                      <Switch
                        checked={entry.shown}
                        disabled={tools.disabled}
                        data-control="switch"
                        className={
                          before !== undefined && before.shown !== entry.shown
                            ? SWITCH_CHANGED_RING
                            : ''
                        }
                        aria-label={t('bar.show', {
                          name: nameOf(entry, facts, t('item.unnamed')),
                        })}
                        onCheckedChange={(shown) =>
                          change({
                            items: patchById(draft.items, id, (now) => ({ ...now, shown })),
                          })
                        }
                      />
                    );
                  }}
                  onChange={(ids) => change({ items: byIds(draft.items, ids) })}
                />
              )}
              {canEdit ? (
                <div>
                  <Button
                    variant="secondary"
                    disabled={
                      tools.disabled || draft.items.length >= limits.items || tools.room === 0
                    }
                    onClick={() => show('add')}
                  >
                    {t('add.open')}
                  </Button>
                </div>
              ) : null}
            </div>
          </Card>
          {item === undefined ? null : (
            <div ref={form} tabIndex={-1} className="min-w-0 scroll-mt-20 outline-none">
              <ItemForm
                key={item.id}
                item={item}
                column={column}
                tools={tools}
                errorAt={(path) => errors[`items[${itemIndex}].${path}`]}
                onColumn={setColumn}
                onChange={(next) => change({ items: patchById(draft.items, item.id, () => next) })}
                onRemove={() => {
                  const next = draft.items.filter((entry) => entry.id !== item.id);
                  change({ items: next });
                  open((next[itemIndex] ?? next[itemIndex - 1])?.id ?? null);
                  bar.current?.focus();
                }}
              />
            </div>
          )}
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
        {(device) => <MenuPreview document={draft} first={current} device={device} tools={tools} />}
      </PreviewModal>
      {dialog === 'add' ? (
        <AddItemsDialog
          bare
          room={Math.min(limits.items - draft.items.length, tools.room)}
          labelMax={limits.itemLabel}
          tools={tools}
          onClose={close}
          onAdd={(entries) => {
            const added = entries.map(({ target, label }) => newItem(target, label));
            change({ items: [...draft.items, ...added] });
            open(added[0]?.id ?? current);
            close();
          }}
        />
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
            canRestore={canPublish}
            blocked={dirty}
            onRestore={(restore) => show({ restore })}
          />
        </Dialog>
      ) : null}
      {dialog === 'publish' ? (
        <CommandDialog
          title={t('publish.title', { name: view.name })}
          confirm={t('publish.action')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() => void send('publish', {}, t('publish.done'))}
        >
          <p className="m-0">{t('publish.body')}</p>
        </CommandDialog>
      ) : null}
      {dialog !== null && typeof dialog === 'object' ? (
        <CommandDialog
          destructive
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
      {dialog === 'copy' ? (
        <CreateMenuDialog source={view} menus={[]} csrfToken={csrfToken} onClose={close} />
      ) : null}
      {dialog === 'rename' ? (
        <RenameMenuDialog
          menu={view}
          csrfToken={csrfToken}
          onClose={close}
          onDone={(name) => {
            setView({ ...view, name });
            toast.success(t('rename.done'));
            close();
          }}
        />
      ) : null}
      {dialog === 'archive' ? (
        <ArchiveMenuDialog
          menu={view}
          canEdit={canEdit}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => {
            toast.success(t('archive.done'));
            router.push(MENUS_PATH);
          }}
        />
      ) : null}
    </div>
  );
}

function Places({
  places,
  onOpen,
}: {
  readonly places: readonly { readonly path: string; readonly text: string }[];
  readonly onOpen: (path: string) => void;
}) {
  return (
    <ul className="m-0 list-disc ps-5">
      {places.map(({ path, text }) => (
        <li key={path}>
          {placeOf(path).item === null ? (
            text
          ) : (
            <Button variant="link" className="text-start" onClick={() => onOpen(path)}>
              {text}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** A place of the document in the admin's own names: "Weekend barbecue › Plan it › Help". */
function placeText(
  document: MenuDocument,
  path: string,
  tools: MenuTools,
  t: MenuTranslate,
  locale: string,
): string {
  const place = placeOf(path);
  const item = place.item === null ? undefined : document.items[place.item];
  if (item === undefined) return t('bar.title');
  const parts = [nameOf(item, tools.facts, t('item.unnamed'))];
  const { panel } = item;
  const entry = (links: readonly Parameters<typeof nameOf>[0][]) => {
    const link = place.entry === null ? undefined : links[place.entry];
    if (link !== undefined) parts.push(nameOf(link, tools.facts, ''));
  };
  if (panel?.kind === 'columns' || panel?.kind === 'columns-banner') {
    const column = place.column === null ? undefined : panel.columns[place.column];
    if (column !== undefined) {
      parts.push(columnTitle(column, tools, t('columns.unnamed', { n: place.column! + 1 })));
      if (column.kind === 'links') entry(column.links);
    }
    if (path.includes('.banner')) parts.push(t('banner.title'));
  } else if (panel?.kind === 'tiles') entry(panel.tiles);
  else if (panel?.kind === 'list') entry(panel.links);
  return partsText(
    parts.filter((part) => part !== ''),
    locale,
    ' › ',
  );
}

/** What a place still needs before a publish, by the end of its path. */
function missingText(path: string, minTiles: number, t: MenuTranslate): string {
  if (path === 'items') return t('missing.items');
  if (path.endsWith('.target')) return t('missing.target');
  if (path.endsWith('.banner')) return t('missing.banner');
  if (path.endsWith('.tiles')) return t('missing.tiles', { min: minTiles });
  if (path.endsWith('.columns')) return t('missing.columns');
  return t('missing.links');
}

function Versions({
  view,
  zone,
  canRestore,
  blocked,
  onRestore,
}: {
  readonly view: MenuView;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly blocked: boolean;
  readonly onRestore: (version: MenuVersion) => void;
}) {
  const t = useTranslations('content.mega-menus.versions');
  const locale = useLocale();
  if (view.versions.length === 0) return <p className="m-0 text-fg-muted">{t('empty')}</p>;
  const changesOf = ({ changes }: MenuVersion) =>
    listText(
      [
        ...(['added', 'removed', 'changed'] as const)
          .filter((kind) => changes[kind] > 0)
          .map((kind) => t(kind, { count: changes[kind] })),
        ...(changes.reordered ? [t('reordered')] : []),
      ],
      locale,
    );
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
                  {partsText(
                    [
                      formatInstantInZone(version.publishedAt, locale, zone),
                      version.publishedBy?.displayName ?? '',
                      changesOf(version),
                    ].filter((part) => part !== ''),
                    locale,
                  )}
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
