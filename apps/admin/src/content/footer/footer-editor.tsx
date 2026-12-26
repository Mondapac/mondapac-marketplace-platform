'use client';

import {
  Badge,
  Banner,
  Button,
  Card,
  CheckboxRow,
  Dialog,
  PreviewModal,
  IconButton,
  Menu,
  PageHeader,
  SWITCH_CHANGED_RING,
  IconChoiceGrid,
  Select,
  Switch,
  SwitchRow,
  TextAreaField,
  TextField,
  toast,
  useUnsavedChangesGuard,
} from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { SiteGlyph, type SiteIconKey } from '@mondapac/ui/site-icons';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { callApi } from '../../api/client.ts';
import { FormSaveBar } from '../../shared/form-save-bar.tsx';
import { formatInstantInZone } from '../../shared/format.ts';
import { listText } from '../../shared/intl.ts';
import { SealGlyph } from '../../shared/seal-glyph.tsx';
import { BlockedWordsWarning } from '../blocked-words-warning.tsx';
import { categoryNameIn } from '../category-name.ts';
import { STALE_CODES, useFooterCommand, type FooterProblem } from './footer-command.ts';
import {
  ABOUT_PATH,
  FOOTER_DRAFT_PATH,
  FOOTER_PUBLISH_PATH,
  FOOTER_RESTORE_PATH,
  TARGET_KINDS,
  blankTarget,
  columnPath,
  draftRequest,
  externalHost,
  freshId,
  linkPath,
  mapProblems,
  moved,
  replaceAt,
  sameDocument,
  targetValue,
  trustPath,
  validate,
  withTargetValue,
  type FooterAdminView,
  type FooterCode,
  type FooterColumn,
  type FooterDocument,
  type FooterErrors,
  type FooterLink,
  type FooterTrustItem,
  type LinkStatus,
  type TargetKind,
} from './footer-form.ts';
import { FooterPreview } from './footer-preview.tsx';

interface Option {
  readonly value: string;
  readonly label: string;
}
interface CategoryTree {
  readonly defaultLocale: string;
  readonly categories: readonly {
    readonly id: string;
    readonly status: string;
    readonly depth: number;
    readonly names: readonly { readonly locale: string; readonly name: string }[];
  }[];
}

type Dialogue =
  | 'publish'
  | 'history'
  | 'reset'
  | { readonly restore: FooterAdminView['versions'][number] }
  | null;

/**
 * CMS › Footer: the footer of the buyer site as a draft. Save draft keeps the working copy; buyers
 * see it only after a platform admin publishes it (like Menus). Without the edit key everything is
 * shown, not changed.
 */
export function FooterEditor({
  view: initial,
  canEdit,
  canPublish,
  csrfToken,
  zone,
}: {
  readonly view: FooterAdminView;
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.footer');
  const locale = useLocale();
  const router = useRouter();
  const command = useFooterCommand(csrfToken);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState(initial);
  const [baseline, setBaseline] = useState<FooterDocument>(initial.draft.document);
  const [draft, setDraft] = useState<FooterDocument>(initial.draft.document);
  const [errors, setErrors] = useState<FooterErrors>({});
  const [summary, setSummary] = useState<string | null>(null);
  const [categories, setCategories] = useState<readonly Option[] | null>(null);
  const [dialog, setDialog] = useState<Dialogue>(null);
  const [previewOpen, setPreviewOpen] = useState(false);

  const limits = view.choices.limits;
  const dirty = !sameDocument(draft, baseline);
  const guard = useUnsavedChangesGuard(dirty, {
    title: t('leave.title'),
    message: t('leave.message'),
    stay: t('leave.stay'),
    leave: t('leave.leave'),
    destructive: true,
  });
  const problem = command.problem;
  const stale = problem !== null && STALE_CODES.has(problem.code);

  // The category list is a courtesy: without it (no permission, no connection) a category link is
  // shown by its id.
  useEffect(() => {
    let live = true;
    void (async () => {
      const tree = await callApi<CategoryTree>('GET', 'catalog/admin/categories');
      if (!live || !tree.ok) return;
      setCategories(
        tree.body.categories
          .filter((category) => category.status === 'active')
          .map((category) => {
            return {
              value: category.id,
              label: `${'\u2003'.repeat(category.depth)}${categoryNameIn(category, locale)}`,
            };
          }),
      );
    })();
    return () => {
      live = false;
    };
  }, [locale]);

  const change = (next: FooterDocument) => {
    setDraft(next);
    setErrors({});
    setSummary(null);
  };

  /** What buyers will get of one link: the status of the saved draft, or the local read. */
  const statusOf = (link: FooterLink): LinkStatus | null => {
    const target = link.target;
    if (target.kind === 'site-page') {
      const page = view.choices.sitePages.find((entry) => entry.key === target.key);
      return page === undefined ? null : page.live ? 'live' : 'page-not-live';
    }
    if (target.kind === 'info-page') {
      const page = view.choices.infoPages.find((entry) => entry.key === target.key);
      return page === undefined ? null : page.live ? 'live' : 'page-not-live';
    }
    if (target.kind === 'category') {
      if (target.id === '') return null;
      const saved = baseline.columns
        .flatMap((column) => column.links)
        .find((entry) => entry.id === link.id);
      if (
        saved !== undefined &&
        saved.target.kind === 'category' &&
        saved.target.id === target.id &&
        view.linkStatus[link.id] !== undefined
      ) {
        return view.linkStatus[link.id] ?? null;
      }
      if (categories === null) return null;
      return categories.some((option) => option.value === target.id) ? 'live' : 'category-archived';
    }
    return 'live';
  };

  async function save(document: FooterDocument = draft, local = true) {
    command.reset();
    if (local) {
      const found = validate(document, limits);
      if (Object.keys(found).length > 0) {
        setErrors(found);
        setSummary(t('error.fields'));
        return;
      }
    }
    const result = await command.run(
      'PUT',
      FOOTER_DRAFT_PATH,
      draftRequest(view.version, document),
    );
    if (result === null) return;
    if (!result.ok) {
      if (result.problem.code === 'validation.failed') {
        setErrors(mapProblems(result.problem.fields));
        setSummary(t('error.fields'));
      }
      return;
    }
    adopt(result.view);
    toast.success(t('saved'));
  }

  function adopt(next: FooterAdminView) {
    setView(next);
    setBaseline(next.draft.document);
    setDraft(next.draft.document);
    setErrors({});
    setSummary(null);
  }

  async function publish() {
    const result = await command.run('POST', FOOTER_PUBLISH_PATH, {
      expectedVersion: view.version,
    });
    if (result === null || !result.ok) return;
    adopt(result.view);
    toast.success(t('published'));
    setDialog(null);
  }

  async function restore(version: number) {
    const result = await command.run('POST', FOOTER_RESTORE_PATH, {
      expectedVersion: view.version,
      version,
    });
    if (result === null || !result.ok) return;
    adopt(result.view);
    toast.success(t('restored', { n: version }));
    setDialog(null);
  }

  async function reset() {
    const result = await command.run(
      'PUT',
      FOOTER_DRAFT_PATH,
      draftRequest(view.version, view.defaults),
    );
    if (result === null || !result.ok) return;
    adopt(result.view);
    toast.success(t('reset-done'));
    setDialog(null);
  }

  function close() {
    command.reset();
    setDialog(null);
  }

  const canPublishNow = canPublish && view.hasDraftChanges && !dirty;
  const blockedPlaces = view.blockedFields.map((path) => t('blocked-place', { path }));
  const err = (path: string, max?: number): string | undefined => {
    const code: FooterCode | undefined = errors[path];
    if (code === undefined) return undefined;
    return code === 'too-long' ? t('error.too-long', { max: max ?? 0 }) : t(`error.${code}`);
  };

  return (
    <div className="flex flex-col gap-4">
      {guard.dialog}
      <PageHeader
        title={t('title')}
        badges={
          <>
            {view.published === null ? (
              <Badge tone="neutral">{t('never-published')}</Badge>
            ) : (
              <Badge tone="success">{t('published-version', { n: view.published.version })}</Badge>
            )}
            {view.hasDraftChanges ? (
              <Badge tone="attention">{t('unpublished-changes')}</Badge>
            ) : null}
          </>
        }
        actions={
          <>
            <Button variant="secondary" onClick={() => setDialog('history')}>
              {t('history')}
            </Button>
            {canEdit ? (
              <Menu
                label={t('more')}
                items={[
                  {
                    id: 'reset',
                    label: t('reset'),
                    disabled: command.pending || dirty,
                    ...(dirty ? { reason: t('save-first') } : {}),
                    onSelect: () => {
                      command.reset();
                      setDialog('reset');
                    },
                  },
                ]}
              />
            ) : null}
            <Button variant="secondary" onClick={() => setPreviewOpen(true)}>
              {t('preview-open')}
            </Button>
            {canPublish ? (
              <Button
                disabled={!canPublishNow || command.pending}
                aria-describedby={canPublishNow ? undefined : 'footer-publish-hint'}
                title={
                  canPublishNow
                    ? undefined
                    : dirty
                      ? t('publish-save-first')
                      : t('nothing-to-publish')
                }
                onClick={() => {
                  command.reset();
                  setDialog('publish');
                }}
              >
                {t('publish')}
              </Button>
            ) : null}
          </>
        }
      />
      {canPublish && !canPublishNow ? (
        <p id="footer-publish-hint" className="sr-only">
          {dirty ? t('publish-save-first') : t('nothing-to-publish')}
        </p>
      ) : null}
      {canEdit ? null : <Banner tone="info">{t('read-only')}</Banner>}
      {problem !== null && dialog === null && problem.code !== 'validation.failed' ? (
        <Banner tone="critical">
          <span>{problemText(problem, t)}</span>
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
      {summary === null ? null : <Banner tone="critical">{summary}</Banner>}
      <BlockedWordsWarning places={blockedPlaces} />
      <div className="grid min-w-0 gap-4">
        <form
          noValidate
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <fieldset
            disabled={!canEdit || command.pending}
            className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0"
          >
            <TrustSection
              draft={draft}
              baseline={baseline}
              limits={limits}
              icons={view.choices.icons}
              err={err}
              change={change}
            />
            <BrandSection
              draft={draft}
              baseline={baseline}
              limits={limits}
              err={err}
              change={change}
            />
            <ColumnsSection
              draft={draft}
              baseline={baseline}
              view={view}
              categories={categories}
              statusOf={statusOf}
              err={err}
              change={change}
            />
            <BottomSection draft={draft} baseline={baseline} view={view} change={change} />
          </fieldset>
          {canEdit ? (
            <FormSaveBar
              dirty={dirty}
              saving={command.pending && dialog === null}
              saveLabel={t('save-draft')}
              note={t('draft-note')}
              onDiscard={() => {
                setDraft(baseline);
                setErrors({});
                setSummary(null);
                command.reset();
              }}
            />
          ) : null}
        </form>
      </div>
      <PreviewModal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={t('preview.title')}
        unsavedNote={t('preview.note')}
        labels={{
          desktop: t('preview.desktop'),
          mobile: t('preview.mobile'),
          device: t('preview.mode'),
          close: t('close'),
        }}
      >
        {(device) => <FooterPreview document={draft} statusOf={statusOf} device={device} />}
      </PreviewModal>
      {dialog === null ? null : (
        <Dialog
          open
          initialFocus={cancelButton}

          title={
            dialog === 'publish'
              ? t('publish-title')
              : dialog === 'history'
                ? t('history')
                : dialog === 'reset'
                  ? t('reset-title')
                  : t('restore-title', { n: dialog.restore.version })
          }
          onClose={close}
          actions={
            dialog === 'history' ? (
              <Button ref={cancelButton} variant="secondary" onClick={close}>
                {t('close')}
              </Button>
            ) : (
              <>
                <Button ref={cancelButton} variant="secondary" onClick={close}>
                  {t('cancel')}
                </Button>
                {stale ? (
                  <Button
                    onClick={() => {
                      close();
                      router.refresh();
                    }}
                  >
                    {t('reload')}
                  </Button>
                ) : (
                  <Button
                    variant={dialog === 'publish' ? 'primary' : 'destructive-solid'}
                    loading={command.pending}
                    onClick={() =>
                      void (dialog === 'publish'
                        ? publish()
                        : dialog === 'reset'
                          ? reset()
                          : restore(dialog.restore.version))
                    }
                  >
                    {dialog === 'publish'
                      ? t('publish-confirm')
                      : dialog === 'reset'
                        ? t('reset-confirm')
                        : t('restore-confirm')}
                  </Button>
                )}
              </>
            )
          }
        >
          <div className="flex flex-col gap-3">
            {problem === null || dialog === 'history' ? null : (
              <Banner tone="critical">{problemText(problem, t)}</Banner>
            )}
            {dialog === 'history' ? (
              <History
                view={view}
                locale={locale}
                zone={zone}
                canRestore={canPublish}
                disabled={command.pending || dirty}
                onRestore={(version) => {
                  command.reset();
                  setDialog({ restore: version });
                }}
              />
            ) : (
              <p>
                {dialog === 'publish'
                  ? t('publish-body')
                  : dialog === 'reset'
                    ? t('reset-body')
                    : t('restore-body')}
              </p>
            )}
          </div>
        </Dialog>
      )}
    </div>
  );
}

type Translate = ReturnType<typeof useTranslations<'content.footer'>>;

function problemText(problem: FooterProblem, t: Translate): string {
  if (problem.status === 403) return t('error.denied');
  switch (problem.code) {
    case 'storefront.conflict':
      return t('error.conflict');
    case 'storefront.nothing-to-publish':
      return t('error.nothing');
    case 'storefront.version-not-found':
      return t('error.gone');
    case 'network':
      return t('error.network');
    default:
      return t('error.save');
  }
}

type ErrFn = (path: string, max?: number) => string | undefined;
type Change = (next: FooterDocument) => void;

function MoveButtons({
  index,
  count,
  name,
  onMove,
}: {
  readonly index: number;
  readonly count: number;
  readonly name: string;
  readonly onMove: (by: -1 | 1) => void;
}) {
  const t = useTranslations('content.footer');
  return (
    <>
      <IconButton
        icon="chevron-up"
        label={t('up', { name })}
        disabled={index === 0}
        onClick={() => onMove(-1)}
      />
      <IconButton
        icon="chevron-down"
        label={t('down', { name })}
        disabled={index === count - 1}
        onClick={() => onMove(1)}
      />
    </>
  );
}

/** The storefront draws each trust icon from one of its line icons; the seal is the certificate seal. */
const TRUST_SHAPES: Readonly<Record<string, SiteIconKey>> = {
  truck: 'truck',
  receipt: 'receipt',
  lock: 'lock',
  support: 'chat',
  returns: 'repeat',
  local: 'store',
  leaf: 'leaf',
};

function trustGlyph(icon: string) {
  if (icon === 'seal') return <SealGlyph artworkKey="seal" small />;
  const shape = Object.hasOwn(TRUST_SHAPES, icon) ? TRUST_SHAPES[icon] : undefined;
  return shape === undefined ? undefined : <SiteGlyph name={shape} />;
}

function TrustSection({
  draft,
  baseline,
  limits,
  icons,
  err,
  change,
}: {
  readonly draft: FooterDocument;
  readonly baseline: FooterDocument;
  readonly limits: FooterAdminView['choices']['limits'];
  readonly icons: readonly string[];
  readonly err: ErrFn;
  readonly change: Change;
}) {
  const t = useTranslations('content.footer');
  const removal = useConfirmRemove();
  const items = draft.trustBar.items;
  const setItems = (next: readonly FooterTrustItem[]) =>
    change({ ...draft, trustBar: { ...draft.trustBar, items: next } });
  const patch = (index: number, next: Partial<FooterTrustItem>) =>
    setItems(replaceAt(items, index, { ...items[index]!, ...next }));
  return (
    <Card title={t('trust.title')}>
      {removal.dialog}
      <SwitchRow
        label={t('trust.show')}
        checked={draft.trustBar.shown}
        changed={draft.trustBar.shown !== baseline.trustBar.shown}
        onCheckedChange={(shown) => change({ ...draft, trustBar: { ...draft.trustBar, shown } })}
      />
      <ol className="m-0 flex list-none flex-col gap-3 p-0">
        {items.map((item, index) => {
          const name =
            item.title.trim() === '' ? t('trust.row', { n: index + 1 }) : item.title.trim();
          return (
            <li
              key={item.id}
              className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3"
            >
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <IconChoiceGrid
                    legend={t('trust.icon')}
                    name={`trust-icon-${index}`}
                    value={item.icon}
                    options={icons.map((icon) => ({
                      value: icon,
                      label: t(`icon.${icon}` as 'icon.seal'),
                      glyph: trustGlyph(icon),
                    }))}
                    onChange={(value) => patch(index, { icon: value })}
                  />
                </div>
                <TextField
                  label={t('trust.item-title')}
                  value={item.title}
                  autoComplete="off"
                  error={err(trustPath(index, 'title'), limits.trustTitle)}
                  help={t('max', { max: limits.trustTitle })}
                  onChange={(event) => patch(index, { title: event.target.value })}
                />
                <TextField
                  label={t('trust.short-title')}
                  value={item.shortTitle}
                  autoComplete="off"
                  error={err(trustPath(index, 'shortTitle'), limits.trustShortTitle)}
                  help={t('max', { max: limits.trustShortTitle })}
                  onChange={(event) => patch(index, { shortTitle: event.target.value })}
                />
                <TextField
                  label={t('trust.text')}
                  value={item.text}
                  autoComplete="off"
                  error={err(trustPath(index, 'text'), limits.trustText)}
                  help={t('max', { max: limits.trustText })}
                  onChange={(event) => patch(index, { text: event.target.value })}
                />
              </div>
              <div className="flex flex-wrap items-center justify-end gap-1">
                <MoveButtons
                  index={index}
                  count={items.length}
                  name={name}
                  onMove={(by) => setItems(moved(items, index, by))}
                />
                <span className="text-sm text-fg-muted">
                  {item.shown ? t('shown') : t('hidden')}
                </span>
                <Switch
                  checked={item.shown}
                  className={
                    item.shown !==
                      baseline.trustBar.items.find((entry) => entry.id === item.id)?.shown &&
                    baseline.trustBar.items.some((entry) => entry.id === item.id)
                      ? SWITCH_CHANGED_RING
                      : ''
                  }
                  aria-label={t('show-switch', { name })}
                  onCheckedChange={(shown) => patch(index, { shown })}
                />
                <Button
                  variant="secondary"
                  aria-label={t('remove-row', { name })}
                  onClick={() =>
                    removal.ask({
                      what: { name },
                      effect: 'publish',
                      onConfirm: () => setItems(items.filter((_, i) => i !== index)),
                    })
                  }
                >
                  {t('remove')}
                </Button>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          variant="secondary"
          disabled={items.length >= limits.trustItems}
          onClick={() =>
            setItems([
              ...items,
              {
                id: freshId(draft, 'trust'),
                icon: icons[0] ?? 'seal',
                title: '',
                shortTitle: '',
                text: '',
                shown: true,
              },
            ])
          }
        >
          {t('trust.add')}
        </Button>{' '}
        <span className="text-sm text-fg-muted">
          {t('count', { count: items.length, max: limits.trustItems })}
        </span>
      </div>
    </Card>
  );
}

function BrandSection({
  draft,
  baseline,
  limits,
  err,
  change,
}: {
  readonly draft: FooterDocument;
  readonly baseline: FooterDocument;
  readonly limits: FooterAdminView['choices']['limits'];
  readonly err: ErrFn;
  readonly change: Change;
}) {
  const t = useTranslations('content.footer');
  const length = [...draft.about.text.trim()].length;
  const contact = (key: 'supportEmail' | 'deliveringTo' | 'socialLinks', value: boolean) =>
    change({ ...draft, contact: { ...draft.contact, [key]: value } });
  return (
    <Card title={t('brand.title')}>
      <p className="m-0 text-sm text-fg-muted">
        {t('brand.logo')}{' '}
        <a
          className="font-medium text-link underline"
          href="/settings/storefront/appearance"
          aria-label={t('edit-logo')}
        >
          {t('edit-there')}
        </a>
      </p>
      <TextAreaField
        label={t('brand.about')}
        rows={3}
        value={draft.about.text}
        error={err(ABOUT_PATH, limits.about)}
        counter={`${length} / ${limits.about}`}
        onChange={(event) => change({ ...draft, about: { text: event.target.value } })}
      />
      <SwitchRow
        label={t('brand.support-email')}
        help={t('brand.support-email-help')}
        checked={draft.contact.supportEmail}
        changed={draft.contact.supportEmail !== baseline.contact.supportEmail}
        onCheckedChange={(value) => contact('supportEmail', value)}
      />
      <p className="m-0 text-sm">
        <a
          className="font-medium text-link underline"
          href="/settings/support"
          aria-label={t('edit-support')}
        >
          {t('edit-there')}
        </a>
      </p>
      <SwitchRow
        label={t('brand.delivering')}
        help={t('brand.delivering-help')}
        checked={draft.contact.deliveringTo}
        changed={draft.contact.deliveringTo !== baseline.contact.deliveringTo}
        onCheckedChange={(value) => contact('deliveringTo', value)}
      />
      <SwitchRow
        label={t('brand.social')}
        help={t('brand.social-help')}
        checked={draft.contact.socialLinks}
        changed={draft.contact.socialLinks !== baseline.contact.socialLinks}
        onCheckedChange={(value) => contact('socialLinks', value)}
      />
      <p className="m-0 text-sm">
        <a
          className="font-medium text-link underline"
          href="/settings/storefront/social-media"
          aria-label={t('edit-social')}
        >
          {t('edit-there')}
        </a>
      </p>
    </Card>
  );
}

const STATUS_TONE = {
  live: 'success',
  'page-not-live': 'attention',
  'category-archived': 'critical',
  unknown: 'neutral',
} as const;

function ColumnsSection({
  draft,
  baseline,
  view,
  categories,
  statusOf,
  err,
  change,
}: {
  readonly draft: FooterDocument;
  readonly baseline: FooterDocument;
  readonly view: FooterAdminView;
  readonly categories: readonly Option[] | null;
  readonly statusOf: (link: FooterLink) => LinkStatus | null;
  readonly err: ErrFn;
  readonly change: Change;
}) {
  const t = useTranslations('content.footer');
  const limits = view.choices.limits;
  const removal = useConfirmRemove();
  const columns = draft.columns;
  const setColumns = (next: readonly FooterColumn[]) => change({ ...draft, columns: next });
  const patchColumn = (index: number, next: Partial<FooterColumn>) =>
    setColumns(replaceAt(columns, index, { ...columns[index]!, ...next }));
  return (
    <Card title={t('columns.title')}>
      {removal.dialog}
      <p className="m-0 text-sm text-fg-muted">
        {t('columns.help', {
          min: limits.minColumns,
          max: limits.maxColumns,
          links: limits.linksPerColumn,
        })}
      </p>
      <ol className="m-0 flex list-none flex-col gap-4 p-0">
        {columns.map((column, c) => {
          const name =
            column.title.trim() === '' ? t('columns.row', { n: c + 1 }) : column.title.trim();
          const links = column.links;
          const setLinks = (next: readonly FooterLink[]) => patchColumn(c, { links: next });
          return (
            <li
              key={column.id}
              aria-label={name}
              className="flex min-w-0 flex-col gap-3 rounded-md border border-line p-3"
            >
              <div className="flex flex-wrap items-end justify-between gap-2">
                <div className="min-w-0 flex-1 basis-48">
                  <TextField
                    label={t('columns.column-title')}
                    value={column.title}
                    autoComplete="off"
                    error={err(columnPath(c, 'title'), limits.columnTitle)}
                    onChange={(event) => patchColumn(c, { title: event.target.value })}
                  />
                </div>
                <div className="flex items-center gap-1">
                  <MoveButtons
                    index={c}
                    count={columns.length}
                    name={name}
                    onMove={(by) => setColumns(moved(columns, c, by))}
                  />
                  <Button
                    variant="secondary"
                    aria-label={t('remove-row', { name })}
                    disabled={columns.length <= limits.minColumns}
                    onClick={() =>
                      removal.ask({
                        what: { name },
                        effect: 'publish',
                        onConfirm: () => setColumns(columns.filter((_, i) => i !== c)),
                      })
                    }
                  >
                    {t('remove')}
                  </Button>
                </div>
              </div>
              <ol className="m-0 flex list-none flex-col gap-2 p-0">
                {links.map((link, l) => (
                  <LinkRow
                    key={link.id}
                    link={link}
                    column={c}
                    index={l}
                    count={links.length}
                    view={view}
                    categories={categories}
                    status={statusOf(link)}
                    changedShown={
                      baseline.columns
                        .flatMap((entry) => entry.links)
                        .find((entry) => entry.id === link.id)?.shown !== link.shown &&
                      baseline.columns.some((entry) => entry.links.some((x) => x.id === link.id))
                    }
                    err={err}
                    onPatch={(next) => setLinks(replaceAt(links, l, { ...link, ...next }))}
                    onMove={(by) => setLinks(moved(links, l, by))}
                    onRemove={() => setLinks(links.filter((_, i) => i !== l))}
                  />
                ))}
              </ol>
              <div>
                <Button
                  variant="secondary"
                  aria-label={t('columns.add-link-to', { name })}
                  disabled={links.length >= limits.linksPerColumn}
                  onClick={() =>
                    setLinks([
                      ...links,
                      {
                        id: freshId(draft, 'link'),
                        label: '',
                        target: blankTarget('site-page'),
                        shown: true,
                      },
                    ])
                  }
                >
                  {t('columns.add-link')}
                </Button>{' '}
                <span className="text-sm text-fg-muted">
                  {t('count', { count: links.length, max: limits.linksPerColumn })}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
      <div>
        <Button
          variant="secondary"
          disabled={columns.length >= limits.maxColumns}
          onClick={() =>
            setColumns([
              ...columns,
              {
                id: freshId(draft, 'column'),
                title: '',
                links: [
                  {
                    id: freshId(draft, 'link'),
                    label: '',
                    target: blankTarget('site-page'),
                    shown: true,
                  },
                ],
              },
            ])
          }
        >
          {t('columns.add')}
        </Button>{' '}
        <span className="text-sm text-fg-muted">
          {t('count', { count: columns.length, max: limits.maxColumns })}
        </span>
      </div>
    </Card>
  );
}

function LinkRow({
  link,
  column,
  index,
  count,
  view,
  categories,
  status,
  changedShown,
  err,
  onPatch,
  onMove,
  onRemove,
}: {
  readonly link: FooterLink;
  readonly column: number;
  readonly index: number;
  readonly count: number;
  readonly view: FooterAdminView;
  readonly categories: readonly Option[] | null;
  readonly status: LinkStatus | null;
  readonly changedShown: boolean;
  readonly err: ErrFn;
  readonly onPatch: (next: Partial<FooterLink>) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.footer');
  const locale = useLocale();
  const removal = useConfirmRemove();
  const limits = view.choices.limits;
  const target = link.target;
  const name =
    link.label.trim() === '' ? t('columns.link-row', { n: index + 1 }) : link.label.trim();
  const targetError = err(linkPath(column, index, 'target'), limits.externalUrl);
  const withCurrent = (options: readonly Option[], value: string): Option[] =>
    value === '' || options.some((option) => option.value === value)
      ? [...options]
      : [{ value, label: value }, ...options];
  const pageOptions = (pages: readonly { key: string; path: string; live: boolean }[]): Option[] =>
    pages.map((page) => ({
      value: page.key,
      label: `${ltr(page.path, locale)}${page.live ? '' : ` (${t('status.page-not-live')})`}`,
    }));
  const host = target.kind === 'external' ? externalHost(target.url) : null;
  return (
    <li
      className={`flex min-w-0 flex-col gap-2 rounded-md border border-line p-3 ${
        link.shown ? 'bg-surface' : 'bg-muted/60'
      }`}
    >
      {removal.dialog}
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField
          label={t('columns.label')}
          value={link.label}
          autoComplete="off"
          error={err(linkPath(column, index, 'label'), limits.linkLabel)}
          help={t('max', { max: limits.linkLabel })}
          onChange={(event) => onPatch({ label: event.target.value })}
        />
        <Select
          label={t('columns.goes-to')}
          value={target.kind}
          options={TARGET_KINDS.map((kind) => ({ value: kind, label: t(`kind.${kind}`) }))}
          onChange={(event) => onPatch({ target: blankTarget(event.target.value as TargetKind) })}
        />
        {target.kind === 'path' || target.kind === 'external' ? (
          <TextField
            label={t(`kind.${target.kind}`)}
            value={targetValue(target)}
            autoComplete="off"
            placeholder={target.kind === 'path' ? '/offers' : 'https://'}
            error={targetError}
            help={
              targetError !== undefined
                ? undefined
                : target.kind === 'external' && host !== null
                  ? t('columns.host', { host })
                  : t(target.kind === 'path' ? 'columns.path-help' : 'columns.external-help')
            }
            onChange={(event) => onPatch({ target: withTargetValue(target, event.target.value) })}
          />
        ) : (
          <Select
            label={t(`kind.${target.kind}`)}
            value={targetValue(target)}
            placeholder={t('choose')}
            error={targetError}
            options={
              target.kind === 'site-page'
                ? pageOptions(view.choices.sitePages)
                : target.kind === 'info-page'
                  ? pageOptions(view.choices.infoPages)
                  : withCurrent(categories ?? [], targetValue(target))
            }
            onChange={(event) => onPatch({ target: withTargetValue(target, event.target.value) })}
          />
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-1">
        {status === null ? null : <Badge tone={STATUS_TONE[status]}>{t(`status.${status}`)}</Badge>}
        <MoveButtons index={index} count={count} name={name} onMove={onMove} />
        <span className="text-sm text-fg-muted">{link.shown ? t('shown') : t('hidden')}</span>
        <Switch
          checked={link.shown}
          className={changedShown ? SWITCH_CHANGED_RING : ''}
          aria-label={t('show-switch', { name })}
          onCheckedChange={(shown) => onPatch({ shown })}
        />
        <Button
          variant="secondary"
          aria-label={t('remove-row', { name })}
          onClick={() =>
            removal.ask({ what: { name }, effect: 'publish', onConfirm: () => onRemove() })
          }
        >
          {t('remove')}
        </Button>
      </div>
    </li>
  );
}

function BottomSection({
  draft,
  baseline,
  view,
  change,
}: {
  readonly draft: FooterDocument;
  readonly baseline: FooterDocument;
  readonly view: FooterAdminView;
  readonly change: Change;
}) {
  const t = useTranslations('content.footer');
  const marks = useTranslations('content.footer.payment');
  const chosen = new Set(draft.bottomBar.paymentMarks);
  return (
    <Card title={t('bottom.title')}>
      <p className="m-0 text-sm text-fg-muted">
        {t.rich('bottom.company', {
          link: (chunks) => (
            <a className="font-medium text-link underline" href="/settings/business-details">
              {chunks}
            </a>
          ),
        })}
      </p>
      <p className="m-0 text-sm text-fg-muted">{t('bottom.legal')}</p>
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <legend className="mb-1 text-sm font-medium">{t('bottom.marks')}</legend>
        {view.choices.paymentMarks.map((mark) => (
          <CheckboxRow
            key={mark}
            touch
            label={marks(mark as 'visa')}
            checked={chosen.has(mark)}
            onChange={(event) =>
              change({
                ...draft,
                bottomBar: {
                  ...draft.bottomBar,
                  paymentMarks: view.choices.paymentMarks.filter((entry) =>
                    entry === mark ? event.target.checked : chosen.has(entry),
                  ),
                },
              })
            }
          />
        ))}
      </fieldset>
      <SwitchRow
        label={t('bottom.back-to-top')}
        checked={draft.bottomBar.backToTop}
        changed={draft.bottomBar.backToTop !== baseline.bottomBar.backToTop}
        onCheckedChange={(backToTop) =>
          change({ ...draft, bottomBar: { ...draft.bottomBar, backToTop } })
        }
      />
    </Card>
  );
}

function History({
  view,
  locale,
  zone,
  canRestore,
  disabled,
  onRestore,
}: {
  readonly view: FooterAdminView;
  readonly locale: string;
  readonly zone: string;
  readonly canRestore: boolean;
  readonly disabled: boolean;
  readonly onRestore: (version: FooterAdminView['versions'][number]) => void;
}) {
  const t = useTranslations('content.footer');
  if (view.versions.length === 0)
    return <p className="text-sm text-fg-muted">{t('versions-empty')}</p>;
  return (
    <ol aria-label={t('history')} className="m-0 flex list-none flex-col gap-2 p-0">
      {view.versions.map((version) => (
        <li key={version.version} className="flex items-center justify-between gap-x-4 gap-y-2">
          <span className="flex min-w-0 flex-col">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{t('version', { n: version.version })}</span>
              {view.published?.version === version.version ? (
                <Badge tone="success">{t('state-live')}</Badge>
              ) : null}
              {version.restoredFrom === null ? null : (
                <Badge tone="neutral">{t('restored-from', { n: version.restoredFrom })}</Badge>
              )}
            </span>
            <span className="text-sm text-fg-muted">
              {formatInstantInZone(version.publishedAt, locale, zone)}
              {version.changed.length === 0
                ? ''
                : ` · ${listText(
                    version.changed.map((section) => t(`section.${section}` as 'section.about')),
                    locale,
                  )}`}
            </span>
          </span>
          {canRestore && view.published?.version !== version.version ? (
            <Button variant="secondary" disabled={disabled} onClick={() => onRestore(version)}>
              {t('restore')}
            </Button>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
