'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  Dialog,
  Menu,
  PageHeader,
  SwitchRow,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { listText, partsText } from '../../shared/intl.ts';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { useDocumentCommand } from '../document-command.ts';
import { AddItemsDialog } from '../mega-menus/add-items-dialog.tsx';
import type { MenuErrors } from '../mega-menus/menu-document.ts';
import { statusNote, type MenuTools } from '../mega-menus/menu-tools.ts';
import { useMenuFacts } from '../mega-menus/use-menu-facts.ts';
import { AddCategoriesDialog } from './add-categories-dialog.tsx';
import {
  asMenuDocument,
  categoryTarget,
  changesOf,
  cleaned,
  defaultsCopy,
  entryOf,
  mapProblems,
  movedBy,
  newShortcut,
  placeOf,
  reordered,
  sameBrowseMenu,
  validate,
  withAutomatic,
  withEntryAt,
  withCategories,
  withCategory,
  withShortcut,
  withoutEntry,
  type BrowseEntry,
  type BrowseEntryRef,
  type BrowseList,
} from './browse-menu-document.ts';
import { BrowseMenuPreview, browseShownOf } from './browse-menu-preview.tsx';
import { CategoryForm } from './category-form.tsx';
import { linkLimitsOf } from './left-menu-document.ts';
import { LinkForm } from './link-form.tsx';
import {
  BackToList,
  CommandDialog,
  STALE_CODES,
  SiteMenuStatusBadges,
  Versions,
  problemText,
} from './site-menu-parts.tsx';
import { SITE_MENU_PAGES, siteNameOf } from './site-menu-pages.ts';
import {
  SITE_MENUS_PATH,
  siteMenuApiPath,
  type BrowseCategory,
  type BrowseMenuDocument,
  type BrowseMenuView,
  type SiteMenuGates,
  type SiteMenuLink,
  type SiteMenuVersion,
} from './site-menu-types.ts';

type Dialogue =
  | 'publish'
  | 'versions'
  | 'add'
  | 'add-categories'
  | 'reset'
  | { readonly restore: SiteMenuVersion }
  | null;

const firstRef = (document: BrowseMenuDocument): BrowseEntryRef | null => {
  const shortcut = document.shortcuts[0];
  if (shortcut !== undefined) return { list: 'shortcuts', id: shortcut.id };
  const category = document.categories.automatic ? undefined : document.categories.items[0];
  return category === undefined ? null : { list: 'categories', id: category.id };
};

/**
 * CMS › Menus › Browse menu (design v7, section 7): the shortcuts at the top of the Browse products
 * panel and its categories, all top ones kept up to date or chosen by hand; the open entry's form
 * beside them and a preview of the unsaved draft. Save draft keeps the working copy; buyers see it
 * only after a publish, as with the left menu. Buyers get this menu on every page, with the mega
 * menu on or off. Without the edit key everything is shown, not changed.
 */
export function BrowseMenuEditor({
  view: initial,
  gates,
  csrfToken,
  zone,
  megaMenusLink,
}: {
  readonly view: BrowseMenuView;
  readonly gates: SiteMenuGates;
  readonly csrfToken: string;
  readonly zone: string;
  /** The admin may open CMS › Mega menus: the line at the top links to it. */
  readonly megaMenusLink: boolean;
}) {
  const locale = useLocale();
  const t = useTranslations('content.site-menus');
  const tb = useTranslations('content.site-menus.browse');
  const tm = useTranslations('content.mega-menus');
  const router = useRouter();
  const command = useDocumentCommand<BrowseMenuView>(csrfToken);
  const [view, setView] = useState(initial);
  const baseline = view.draft.document;
  const [draft, setDraft] = useState<BrowseMenuDocument>(baseline);
  const [errors, setErrors] = useState<MenuErrors>({});
  const [dialog, setDialog] = useState<Dialogue>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [current, setCurrent] = useState<BrowseEntryRef | null>(() => firstRef(baseline));
  const shortcutsList = useRef<HTMLDivElement>(null);
  const categoriesList = useRef<HTMLDivElement>(null);
  const form = useRef<HTMLDivElement>(null);
  // The entry's form is below the lists on a narrow screen: opening an entry goes there.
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
  const dirty = !sameBrowseMenu(draft, baseline);
  const leave = useEditorLeaveGuard(dirty, tb('title'));
  const { problem } = command;
  const stale = problem !== null && STALE_CODES.has(problem.code);
  const { automatic, items: categories } = draft.categories;
  const shortcutRoom = Math.max(0, limits.shortcuts - draft.shortcuts.length);
  const categoryRoom = Math.max(0, limits.categories - categories.length);
  const tools: MenuTools = {
    facts,
    limits: linkLimitsOf(limits),
    room: shortcutRoom,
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
  const categoryNameOf = (entry: BrowseCategory): string =>
    entry.label?.trim() || facts.of(categoryTarget(entry)).name;
  const entryName = ({ list, entry }: BrowseEntry): string =>
    list === 'shortcuts' ? nameOf(entry) : categoryNameOf(entry);

  const shortcut =
    current?.list === 'shortcuts'
      ? draft.shortcuts.find((link) => link.id === current.id)
      : undefined;
  const category =
    current?.list === 'categories' && !automatic
      ? categories.find((entry) => entry.id === current.id)
      : undefined;

  const change = (next: BrowseMenuDocument) => {
    setDraft(next);
    setErrors({});
  };
  const open = (ref: BrowseEntryRef | null) => setCurrent(ref);
  const refuse = (found: MenuErrors, document: BrowseMenuDocument) => {
    setErrors(found);
    const wrong = Object.keys(found)
      .map((path) => entryOf(document, path))
      .find((ref) => ref !== null);
    if (wrong !== undefined && wrong !== null) {
      setCurrent(wrong);
      setVisit((n) => n + 1);
    }
  };
  function adopt(next: BrowseMenuView) {
    setView(next);
    setDraft(next.draft.document);
    setErrors({});
    const { shortcuts, categories: chosen } = next.draft.document;
    const there =
      current !== null &&
      (current.list === 'shortcuts' ? shortcuts : chosen.items).some(
        (entry) => entry.id === current.id,
      );
    if (!there) open(firstRef(next.draft.document));
  }

  async function save() {
    command.reset();
    const document = cleaned(draft);
    const found = validate(document, limits);
    if (Object.keys(found).length > 0) {
      refuse(found, document);
      return;
    }
    const result = await command.run('PUT', `${siteMenuApiPath('browse')}/draft`, {
      expectedVersion: view.version,
      document,
    });
    if (result === null) return;
    if (!result.ok) {
      if (result.problem.code === 'validation.failed') {
        refuse(mapProblems(result.problem.fields), document);
      }
      return;
    }
    adopt(result.view);
    toast.success(t('saved'));
  }

  async function send(path: string, body: Record<string, unknown>, done: string) {
    const result = await command.run('POST', `${siteMenuApiPath('browse')}/${path}`, {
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

  const removal = useConfirmRemove();
  const askRemove = (ref: BrowseEntryRef, name: string) =>
    removal.ask({
      what: { name },
      effect: 'publish',
      undo: true,
      onConfirm: () => remove(ref, name),
    });
  const remove = (ref: BrowseEntryRef, name: string) => {
    const before = draft;
    const list: readonly { readonly id: string }[] =
      ref.list === 'shortcuts' ? before.shortcuts : before.categories.items;
    const at = list.findIndex((entry) => entry.id === ref.id);
    if (at === -1) return;
    const next = withoutEntry(before, ref);
    const rest: readonly { readonly id: string }[] =
      ref.list === 'shortcuts' ? next.shortcuts : next.categories.items;
    const neighbour = rest[at] ?? rest[at - 1];
    change(next);
    open(neighbour === undefined ? null : { list: ref.list, id: neighbour.id });
    (ref.list === 'shortcuts' ? shortcutsList : categoriesList).current?.focus();
    toast.success(t('item.removed', { name }), {
      action: {
        label: t('item.undo'),
        onClick: () => {
          // Back into the draft as it is then: a change made after the removal stays.
          setDraft((now) =>
            withEntryAt(
              now,
              ref.list === 'shortcuts'
                ? { list: 'shortcuts', entry: before.shortcuts[at]! }
                : { list: 'categories', entry: before.categories.items[at]! },
              at,
            ),
          );
          open(ref);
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
  const preview = (
    <BrowseMenuPreview
      document={draft}
      facts={facts}
      nameOf={nameOf}
      categoryNameOf={categoryNameOf}
    />
  );
  const openFrom = (list: BrowseList) => (id: string) => {
    open({ list, id });
    setVisit((n) => n + 1);
  };
  const errorAt = (ref: BrowseEntryRef) => (field: 'label' | 'target') =>
    errors[placeOf(draft, ref, field)];
  const categoryIds = categories.map((entry) => entry.id);
  const topCategoryIds = facts.categories.rows
    .filter((row) => row.parentId === null && row.inMenu)
    .map((row) => row.id);

  return (
    <div className="flex flex-col gap-4">
      {leave}
      {removal.dialog}
      <div>
        <BackLink href={SITE_MENUS_PATH} label={t('back')} />
        <PageHeader
          title={tb('title')}
          badges={<SiteMenuStatusBadges status={view.status} />}
          actions={
            <>
              <Button
                variant="secondary"
                className="max-sm:px-2.5 min-[1400px]:hidden"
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
                  aria-describedby={blocker === null ? undefined : 'browse-publish-hint'}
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
          <p id="browse-publish-hint" className="m-0 mt-1 text-end text-sm text-fg-muted">
            {blocker}
          </p>
        ) : null}
      </div>
      <p className="m-0 text-sm text-fg-muted">
        {megaMenusLink
          ? tb.rich('mega-line', {
              link: (chunks) => (
                <Link className="text-link underline" href="/content/mega-menus">
                  {chunks}
                </Link>
              ),
            })
          : tb('mega-line-plain')}
      </p>
      {view.open ? null : <Banner tone="info">{t('not-open')}</Banner>}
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
        <Banner tone="critical">{tb('error.fields')}</Banner>
      )}
      <BlockedWordsWarning
        places={view.blockedFields.map((path) => {
          const ref = entryOf(baseline, path);
          if (ref === null) return tb('title');
          if (ref.list === 'shortcuts') {
            const link = baseline.shortcuts.find((entry) => entry.id === ref.id);
            return link === undefined ? tb('title') : nameOf(link);
          }
          const entry = baseline.categories.items.find((one) => one.id === ref.id);
          return entry === undefined ? tb('title') : categoryNameOf(entry);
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
        <div className="grid min-w-0 items-start gap-4 min-[900px]:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)] min-[1400px]:grid-cols-[minmax(17rem,22rem)_minmax(0,1fr)_22rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card
              title={tb('shortcuts.title', {
                count: draft.shortcuts.length,
                max: limits.shortcuts,
              })}
            >
              <div
                ref={shortcutsList}
                tabIndex={-1}
                className="flex min-w-0 scroll-mt-20 flex-col gap-3 outline-none"
              >
                <p className="m-0 text-sm text-fg-muted">{tb('shortcuts.help')}</p>
                {draft.shortcuts.length === 0 ? (
                  <p className="m-0 text-sm text-fg-muted">{tb('shortcuts.empty')}</p>
                ) : (
                  <PickedList
                    ordered
                    detailed
                    compact
                    removable={false}
                    disabled={tools.disabled}
                    emptyFocus={shortcutsList}
                    current={current?.list === 'shortcuts' ? current.id : null}
                    onOpen={openFrom('shortcuts')}
                    rows={draft.shortcuts.map((link) => {
                      const note = link.shown
                        ? statusNote(tm, facts.statusOf(link.id, link.target))
                        : t('items.hidden');
                      return {
                        value: link.id,
                        label: nameOf(link),
                        description: facts.of(link.target).detail,
                        ...(note === null ? {} : { note }),
                      };
                    })}
                    onChange={(ids) => change(reordered(draft, 'shortcuts', ids))}
                  />
                )}
                {canEdit ? (
                  <div>
                    <Button
                      variant="secondary"
                      disabled={tools.disabled || shortcutRoom === 0}
                      onClick={() => show('add')}
                    >
                      {t('add.open')}
                    </Button>
                    {shortcutRoom === 0 ? (
                      <p className="m-0 mt-1 text-sm text-fg-muted">
                        {tb('shortcuts.full', { max: limits.shortcuts })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Card>
            <Card
              title={
                automatic
                  ? tb('categories.title-auto')
                  : tb('categories.title', { count: categories.length, max: limits.categories })
              }
            >
              <div
                ref={categoriesList}
                tabIndex={-1}
                className="flex min-w-0 scroll-mt-20 flex-col gap-3 outline-none"
              >
                <SwitchRow
                  label={tb('categories.automatic')}
                  help={tb('categories.automatic-help')}
                  checked={automatic}
                  // Off fills the list from the category tree, so it waits for the tree.
                  disabled={tools.disabled || facts.categories.state !== 'ready'}
                  onCheckedChange={(on) => {
                    const next = withAutomatic(draft, on, topCategoryIds, limits.categories);
                    change(next);
                    if (on && current?.list === 'categories') open(firstRef(next));
                    if (!on && current === null) open(firstRef(next));
                  }}
                />
                {facts.categories.state === 'failed' ? (
                  <Banner tone="critical">
                    <p className="m-0">{tb('categories.failed')}</p>
                    <Button variant="secondary" className="mt-2" onClick={facts.categories.retry}>
                      {tb('categories.retry')}
                    </Button>
                  </Banner>
                ) : null}
                {automatic ? (
                  categories.length > 0 ? (
                    <p className="m-0 text-sm text-fg-muted">
                      {tb('categories.kept', { count: categories.length })}
                    </p>
                  ) : null
                ) : categories.length === 0 ? (
                  <p className="m-0 text-sm text-fg-muted">{tb('categories.empty')}</p>
                ) : (
                  <PickedList
                    ordered
                    detailed
                    compact
                    removable={false}
                    disabled={tools.disabled}
                    emptyFocus={categoriesList}
                    current={current?.list === 'categories' ? current.id : null}
                    onOpen={openFrom('categories')}
                    rows={categories.map((entry) => {
                      const target = categoryTarget(entry);
                      const note = entry.shown
                        ? statusNote(tm, facts.statusOf(entry.id, target))
                        : t('items.hidden');
                      const path = partsText(
                        facts.categories.pathOf(entry.categoryId),
                        locale,
                        ' › ',
                      );
                      return {
                        value: entry.id,
                        label: categoryNameOf(entry),
                        description: path === '' ? tb('categories.top') : path,
                        ...(note === null ? {} : { note }),
                      };
                    })}
                    onChange={(ids) => change(reordered(draft, 'categories', ids))}
                  />
                )}
                {canEdit && !automatic ? (
                  <div>
                    <Button
                      variant="secondary"
                      disabled={tools.disabled || categoryRoom === 0}
                      onClick={() => show('add-categories')}
                    >
                      {tb('categories.add')}
                    </Button>
                    {categoryRoom === 0 ? (
                      <p className="m-0 mt-1 text-sm text-fg-muted">
                        {tb('categories.full', { max: limits.categories })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </Card>
          </div>
          {shortcut !== undefined ? (
            <div ref={form} tabIndex={-1} className="min-w-0 scroll-mt-20 outline-none">
              <BackToList target={shortcutsList} />
              <LinkForm
                key={shortcut.id}
                link={shortcut}
                liveName={liveNameOf(shortcut)}
                labelMax={limits.label}
                tools={tools}
                first={draft.shortcuts[0]?.id === shortcut.id}
                last={draft.shortcuts.at(-1)?.id === shortcut.id}
                errorAt={errorAt({ list: 'shortcuts', id: shortcut.id })}
                onChange={(next) => change(withShortcut(draft, next))}
                onMove={(by) => change(movedBy(draft, { list: 'shortcuts', id: shortcut.id }, by))}
                onRemove={() => askRemove({ list: 'shortcuts', id: shortcut.id }, nameOf(shortcut))}
              />
            </div>
          ) : category !== undefined ? (
            <div ref={form} tabIndex={-1} className="min-w-0 scroll-mt-20 outline-none">
              <BackToList target={categoriesList} />
              <CategoryForm
                key={category.id}
                entry={category}
                labelMax={limits.label}
                tools={tools}
                first={categoryIds[0] === category.id}
                last={categoryIds.at(-1) === category.id}
                errorAt={errorAt({ list: 'categories', id: category.id })}
                onChange={(next) => change(withCategory(draft, next))}
                onMove={(by) => change(movedBy(draft, { list: 'categories', id: category.id }, by))}
                onRemove={() =>
                  askRemove({ list: 'categories', id: category.id }, categoryNameOf(category))
                }
              />
            </div>
          ) : (
            <p className="m-0 text-sm text-fg-muted">{tb('choose')}</p>
          )}
          <section
            aria-label={t('preview.title')}
            className="hidden min-w-0 flex-col gap-3 min-[1400px]:flex"
          >
            <h2 className="m-0 text-base font-semibold">{t('preview.title')}</h2>
            {preview}
            <p className="m-0 text-xs text-fg-muted">{tb('preview.note')}</p>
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
              open(firstRef(baseline));
              command.reset();
            }}
          />
        ) : null}
      </form>
      {previewOpen ? (
        <Dialog
          open
          title={t('preview.title')}
          onClose={() => setPreviewOpen(false)}
          actions={
            <Button variant="secondary" onClick={() => setPreviewOpen(false)}>
              {t('close')}
            </Button>
          }
        >
          <div className="flex flex-col gap-3">
            <p className="m-0 text-sm text-fg-muted">{tb('preview.note')}</p>
            {preview}
          </div>
        </Dialog>
      ) : null}
      {dialog === 'add' ? (
        <AddItemsDialog
          room={shortcutRoom}
          labelMax={limits.label}
          tools={tools}
          onClose={close}
          onAdd={(entries) => {
            const added: SiteMenuLink[] = [];
            for (const { target, label } of entries) {
              if (target !== null) added.push(newShortcut(target, label, draft, added));
            }
            change({ ...draft, shortcuts: [...draft.shortcuts, ...added] });
            const first = added[0];
            if (first !== undefined) open({ list: 'shortcuts', id: first.id });
            close();
          }}
        />
      ) : null}
      {dialog === 'add-categories' ? (
        <AddCategoriesDialog
          categories={facts.categories}
          taken={new Set(categories.map((entry) => entry.categoryId))}
          room={categoryRoom}
          onClose={close}
          onAdd={(ids) => {
            const { document, added } = withCategories(draft, ids, limits.categories);
            change(document);
            const first = added[0];
            if (first !== undefined) open({ list: 'categories', id: first.id });
            close();
            toast.success(tb('categories.added', { count: added.length }));
          }}
        />
      ) : null}
      {dialog === 'reset' ? (
        <Dialog
          open
          title={tb('reset.title')}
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
                  open(firstRef(next));
                  close();
                  toast.success(tb('reset.done'));
                }}
              >
                {t('reset.confirm')}
              </Button>
            </>
          }
        >
          <p className="m-0">{tb('reset.body')}</p>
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
            settingText={tb('versions.automatic')}
            zone={zone}
            canRestore={canEdit && view.open}
            blocked={dirty}
            onRestore={(restore) => show({ restore })}
          />
        </Dialog>
      ) : null}
      {dialog === 'publish' ? (
        <CommandDialog
          title={tb('publish.title')}
          confirm={t('publish.action')}
          pending={command.pending}
          problem={problem}
          onClose={close}
          onConfirm={() => void send('publish', {}, tb('publish.done'))}
        >
          <PublishSummary
            view={view}
            entryName={entryName}
            noteOf={({ list, entry }) =>
              !entry.shown
                ? t('items.hidden')
                : list === 'shortcuts'
                  ? statusNote(tm, facts.statusOf(entry.id, entry.target))
                  : statusNote(tm, facts.statusOf(entry.id, categoryTarget(entry)))
            }
            shown={(document) => browseShownOf(document, facts, nameOf, categoryNameOf)}
          />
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

/**
 * What the publish changes for buyers, by name, and a warning when no shortcut would be live or
 * none of the chosen categories is (the site then draws every top category).
 */
function PublishSummary({
  view,
  entryName,
  noteOf,
  shown,
}: {
  readonly view: BrowseMenuView;
  readonly entryName: (entry: BrowseEntry) => string;
  /** Why buyers will not get an entry, or null. */
  readonly noteOf: (entry: BrowseEntry) => string | null;
  readonly shown: (document: BrowseMenuDocument) => ReturnType<typeof browseShownOf>;
}) {
  const locale = useLocale();
  const t = useTranslations('content.site-menus.publish');
  const tb = useTranslations('content.site-menus.browse.publish');
  const before = view.published?.document ?? view.defaults;
  const after = view.draft.document;
  const changes = changesOf(before, after);
  const drawn = shown(after);
  const parts = (['added', 'removed', 'changed'] as const).filter(
    (kind) => changes[kind].length > 0,
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="m-0">{tb('body')}</p>
      {parts.length === 0 && !changes.reordered && !changes.line ? null : (
        <ul className="m-0 flex list-disc flex-col gap-1 ps-5">
          {parts.map((kind) => (
            <li key={kind}>
              {t(kind, {
                count: changes[kind].length,
                names: listText(
                  changes[kind].map((one) => {
                    // An added or changed entry buyers will not get says why beside its name.
                    const note = kind === 'removed' ? null : noteOf(one);
                    return note === null
                      ? entryName(one)
                      : t('with-note', { name: entryName(one), note });
                  }),
                  locale,
                ),
              })}
            </li>
          ))}
          {changes.reordered ? <li>{t('reordered')}</li> : null}
          {changes.line ? (
            <li>{after.categories.automatic ? tb('automatic-on') : tb('automatic-off')}</li>
          ) : null}
        </ul>
      )}
      {drawn.shortcuts.length === 0 ? <Banner tone="attention">{tb('no-shortcuts')}</Banner> : null}
      {drawn.automatic && !after.categories.automatic ? (
        <Banner tone="attention">{tb('no-categories')}</Banner>
      ) : null}
    </div>
  );
}
