'use client';

import {
  Badge,
  Banner,
  Button,
  Dialog,
  RadioGroup,
  RevisionCard,
  SegmentedControl,
  TextField,
  toast,
  type BadgeTone,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { formatInstantInZone } from '../../shared/format.ts';
import { PageActions } from './page-actions.tsx';
import { canPreviewPage, PagePreview, type PreviewByVersion } from './page-preview.tsx';
import { PageEditorHeader } from './page-editor-header.tsx';
import { ScheduleBanner } from './schedule-banner.tsx';
import {
  detailRef,
  discardDraftPath,
  isReadOnlyPage,
  restorePath,
  versionNamePath,
  type PageDetail,
  type PageVersion,
  type PageStarts,
} from './page-types.ts';
import { STALE_CODES, usePageCommand, useProblemText } from './use-page-command.ts';
import { useVersionWording } from './version-wording.ts';

/** The most a name may hold (storefront `VERSION_NAME_MAX`). */
export const VERSION_NAME_MAX = 80;
/** The Changes view shows this many lines, then "Show more changes". */
const CHANGES_PAGE = 50;
import type { ShowcaseAccess } from './publish-dialog.tsx';

const STATE_TONE: Readonly<Record<string, BadgeTone>> = {
  draft: 'attention',
  published: 'success',
  retired: 'neutral',
};

/**
 * The Versions tab: the draft and every version buyers have seen, newest first, as a Timeline of
 * cards (what each changed, who and when, its name) or as one list of Changes. An earlier version
 * is copied into the draft (its content and layout, and on request the page settings it held);
 * buyers see nothing until the page is published. A draft can be discarded: the page then goes
 * back to the published version. Names are free text an admin gives a version.
 */
export function PageVersions({
  page,
  canEdit,
  canPublish,
  canArchive,
  csrfToken,
  showcases,
  starts,
  zone,
}: {
  readonly page: PageDetail;
  readonly canEdit: boolean;
  readonly canPublish: boolean;
  readonly canArchive: boolean;
  /** The showcase keys the Publish dialog uses (list the page's showcases, tick them). */
  readonly showcases?: ShowcaseAccess;
  /** What the More menu offers: Duplicate and Save as layout (page editor PR 3.1). */
  readonly starts?: PageStarts;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.pages.versions');
  const locale = useLocale();
  const router = useRouter();
  const problemText = useProblemText();
  const wording = useVersionWording();
  const command = usePageCommand(csrfToken);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<'timeline' | 'changes'>('timeline');
  // The newest version's card starts open.
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        page.versions.length === 0
          ? []
          : [page.versions.reduce((a, b) => (b.versionNo > a.versionNo ? b : a)).id],
      ),
  );
  const [shownLines, setShownLines] = useState(CHANGES_PAGE);
  const [restoring, setRestoring] = useState<PageVersion | null>(null);
  const [scope, setScope] = useState<'content' | 'content-and-settings'>('content');
  const [naming, setNaming] = useState<PageVersion | null>(null);
  const [name, setName] = useState('');
  const [discarding, setDiscarding] = useState(false);
  const [previewing, setPreviewing] = useState<PreviewByVersion | null>(null);
  const previewable = canPreviewPage(page);

  const readOnly = isReadOnlyPage(page, canEdit);
  const rows = [...page.versions].sort((a, b) => b.versionNo - a.versionNo);
  const ref = detailRef(page);
  const live = rows.find((version) => version.state === 'published') ?? null;
  const problem = command.problem;
  const stale =
    problem !== null &&
    (STALE_CODES.has(problem.code) ||
      problem.code === 'storefront.version-not-found' ||
      problem.code === 'storefront.nothing-to-discard');
  const nameBad = [...name.trim()].length > VERSION_NAME_MAX || /\p{Cc}/u.test(name);

  const who = (version: PageVersion): string =>
    version.by === undefined || version.by === null
      ? ''
      : (version.by.displayName ?? t('by-former'));
  const when = (version: PageVersion): string =>
    formatInstantInZone(
      version.state === 'draft'
        ? (page.draft.updatedAt ?? version.createdAt)
        : (version.publishedAt ?? version.createdAt),
      locale,
      zone,
    );
  const stateText = (version: PageVersion): string =>
    t(
      version.state === 'draft' || version.state === 'published' || version.state === 'retired'
        ? `state-${version.state}`
        : 'state-unknown',
    );

  function close() {
    command.reset();
    setRestoring(null);
    setNaming(null);
    setDiscarding(false);
  }

  async function restore() {
    if (restoring === null) return;
    const withSettings = scope === 'content-and-settings' && restoring.hasSettings === true;
    const result = await command.run('POST', restorePath(ref), {
      versionId: restoring.id,
      ...(withSettings ? { scope } : {}),
      // The editor's layout revision (when the page takes a layout): an older one is refused (409).
      ...(page.draft.layoutRevision === undefined
        ? {}
        : { layoutRevision: page.draft.layoutRevision }),
    });
    if (result === null || !result.ok) return;
    toast.success(t(withSettings ? 'restored-settings' : 'restored', { n: restoring.versionNo }));
    setRestoring(null);
    router.refresh();
  }

  async function saveName(clear: boolean) {
    if (naming === null) return;
    const result = await command.run('PUT', versionNamePath(ref, naming.id), {
      name: clear ? null : name.trim() === '' ? null : name.trim(),
    });
    if (result === null || !result.ok) return;
    const cleared = clear || name.trim() === '';
    toast.success(t(cleared ? 'name-cleared' : 'name-saved', { n: naming.versionNo }));
    setNaming(null);
    router.refresh();
  }

  async function discard() {
    const result = await command.run('POST', discardDraftPath(ref), {});
    if (result === null || !result.ok) return;
    toast.success(t('discarded'));
    setDiscarding(false);
    router.refresh();
  }

  function toggle(id: string) {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  }

  const lines = rows.flatMap((version) =>
    (version.changes?.lines ?? []).map((entry, index) => ({ version, entry, index })),
  );

  const dialogProblem =
    problem === null ? null : (
      <Banner tone="critical">
        {problem.code === 'storefront.version-not-found'
          ? t('error-gone')
          : problem.code === 'storefront.nothing-to-discard'
            ? t('nothing-to-discard')
            : problemText(problem)}
      </Banner>
    );
  const reload = (
    <Button
      onClick={() => {
        close();
        router.refresh();
      }}
    >
      {t('reload')}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      <PageEditorHeader
        page={page}
        tab="versions"
        zone={zone}
        canEdit={canEdit}
        schedule={<ScheduleBanner page={page} canCancel={canPublish} csrfToken={csrfToken} />}
        actions={
          <PageActions
            page={page}
            canPublish={canPublish}
            canArchive={canArchive}
            csrfToken={csrfToken}
            zone={zone}
            showcases={showcases}
            starts={starts}
          />
        }
      />
      {previewing === null ? null : (
        <PagePreview
          key={previewing.versionId}
          page={page}
          csrfToken={csrfToken}
          only={previewing}
          onClose={() => setPreviewing(null)}
        />
      )}
      {rows.length === 0 ? (
        <p className="rounded-md border border-dashed border-line px-3 py-4 text-sm text-fg-muted">
          {t('empty')}
        </p>
      ) : (
        <>
          <SegmentedControl
            label={t('view')}
            value={view}
            options={[
              { value: 'timeline', label: t('view-timeline') },
              { value: 'changes', label: t('view-changes') },
            ]}
            onChange={(value) => setView(value === 'changes' ? 'changes' : 'timeline')}
            className="self-start"
          />
          {view === 'timeline' ? (
            <ol aria-label={t('list')} className="m-0 flex list-none flex-col gap-2 p-0">
              {rows.map((version) => {
                const named = version.name !== undefined && version.name !== null;
                const by = who(version);
                const entries = version.changes?.lines ?? [];
                const extra = (version.changes?.total ?? 0) - entries.length;
                return (
                  <RevisionCard
                    key={version.id}
                    title={
                      named
                        ? t('title-named', { n: version.versionNo, name: version.name ?? '' })
                        : t('version', { n: version.versionNo })
                    }
                    badges={
                      <Badge tone={STATE_TONE[version.state] ?? 'neutral'}>
                        {stateText(version)}
                      </Badge>
                    }
                    summary={wording.summary(version)}
                    meta={
                      by === '' ? when(version) : t('saved-by', { who: by, when: when(version) })
                    }
                    open={open.has(version.id)}
                    onToggle={() => toggle(version.id)}
                  >
                    <div className="flex flex-col gap-3">
                      {entries.length === 0 ? (
                        <p className="text-sm text-fg-muted">{t('no-changes-listed')}</p>
                      ) : (
                        <ul className="m-0 flex list-disc flex-col gap-1 ps-5 text-sm">
                          {entries.map((entry, index) => (
                            <li key={index}>{wording.line(entry)}</li>
                          ))}
                        </ul>
                      )}
                      {extra > 0 ? (
                        <p className="text-sm text-fg-muted">{t('more-lines', { count: extra })}</p>
                      ) : null}
                      {readOnly && !(previewable && version.state !== 'draft') ? null : (
                        <div className="flex flex-wrap gap-2">
                          {previewable && version.state !== 'draft' ? (
                            <Button
                              variant="secondary"
                              aria-label={t('preview-for', { n: version.versionNo })}
                              onClick={() =>
                                setPreviewing({
                                  versionId: version.id,
                                  versionNo: version.versionNo,
                                })
                              }
                            >
                              {t('preview')}
                            </Button>
                          ) : null}
                          {readOnly ? null : (
                            <>
                              <Button
                                variant="secondary"
                                disabled={command.pending}
                                onClick={() => {
                                  command.reset();
                                  setName(version.name ?? '');
                                  setNaming(version);
                                }}
                              >
                                {named ? t('rename') : t('name')}
                              </Button>
                              {version.state === 'draft' ? (
                                live === null ? null : (
                                  <Button
                                    variant="secondary"
                                    disabled={command.pending}
                                    onClick={() => {
                                      command.reset();
                                      setDiscarding(true);
                                    }}
                                  >
                                    {t('discard')}
                                  </Button>
                                )
                              ) : (
                                <Button
                                  variant="secondary"
                                  disabled={command.pending}
                                  aria-label={t('restore-for', { n: version.versionNo })}
                                  onClick={() => {
                                    command.reset();
                                    setScope('content');
                                    setRestoring(version);
                                  }}
                                >
                                  {t('restore')}
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </RevisionCard>
                );
              })}
            </ol>
          ) : lines.length === 0 ? (
            <p className="rounded-md border border-dashed border-line px-3 py-4 text-sm text-fg-muted">
              {t('changes-empty')}
            </p>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="overflow-x-auto rounded-md border border-line">
                <table className="w-full border-collapse text-sm">
                  <caption className="sr-only">{t('changes-caption')}</caption>
                  <thead>
                    <tr className="bg-muted text-start">
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('col-version')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium">
                        {t('col-change')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium max-sm:hidden">
                        {t('col-when')}
                      </th>
                      <th scope="col" className="px-3 py-2 text-start font-medium max-sm:hidden">
                        {t('col-by')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.slice(0, shownLines).map(({ version, entry, index }) => (
                      <tr key={`${version.id}-${index}`} className="border-t border-line align-top">
                        <td className="px-3 py-2 whitespace-nowrap">
                          {t('version', { n: version.versionNo })}
                          {version.name === undefined || version.name === null
                            ? ''
                            : ` · ${version.name}`}
                        </td>
                        <td className="px-3 py-2">
                          {wording.line(entry)}
                          {/* On a phone the When and By columns fold under the change. */}
                          <span className="block text-fg-muted sm:hidden">
                            {who(version) === ''
                              ? when(version)
                              : t('saved-by', { who: who(version), when: when(version) })}
                          </span>
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap max-sm:hidden">
                          {when(version)}
                        </td>
                        <td className="px-3 py-2 max-sm:hidden">{who(version)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {lines.length > shownLines ? (
                <Button
                  variant="secondary"
                  className="self-start"
                  onClick={() => setShownLines(shownLines + CHANGES_PAGE)}
                >
                  {t('show-more')}
                </Button>
              ) : null}
            </div>
          )}
        </>
      )}
      {restoring === null ? null : (
        <Dialog
          open
          initialFocus={cancelButton}
          title={t('restore-title', { n: restoring.versionNo })}
          onClose={close}
          actions={
            <>
              <Button ref={cancelButton} variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              {stale ? (
                reload
              ) : (
                <Button loading={command.pending} onClick={() => void restore()}>
                  {t('restore-confirm')}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {dialogProblem}
            <p>{t('restore-body')}</p>
            {restoring.hasSettings === true ? (
              <RadioGroup
                legend={t('restore-scope')}
                name="restore-scope"
                value={scope}
                onChange={(value) =>
                  setScope(value === 'content-and-settings' ? 'content-and-settings' : 'content')
                }
                options={[
                  {
                    value: 'content',
                    label: t('restore-scope-content'),
                    help: t('restore-scope-content-help'),
                  },
                  {
                    value: 'content-and-settings',
                    label: t('restore-scope-settings'),
                    help: t('restore-scope-settings-help'),
                  },
                ]}
              />
            ) : null}
          </div>
        </Dialog>
      )}
      {naming === null ? null : (
        <Dialog
          open
          title={t('name-title', { n: naming.versionNo })}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              {stale ? (
                reload
              ) : (
                <>
                  {naming.name === undefined || naming.name === null ? null : (
                    <Button
                      variant="secondary"
                      disabled={command.pending}
                      onClick={() => void saveName(true)}
                    >
                      {t('name-clear')}
                    </Button>
                  )}
                  <Button
                    loading={command.pending}
                    disabled={nameBad}
                    onClick={() => void saveName(false)}
                  >
                    {t('name-save')}
                  </Button>
                </>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {dialogProblem}
            <TextField
              autoFocus
              label={t('name-label')}
              value={name}
              autoComplete="off"
              help={t('name-help')}
              error={nameBad ? t('name-bad') : undefined}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
        </Dialog>
      )}
      {discarding ? (
        <Dialog
          open
          initialFocus={cancelButton}
          title={t('discard-title')}
          onClose={close}
          actions={
            <>
              <Button ref={cancelButton} variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              {stale ? (
                reload
              ) : (
                <Button
                  variant="destructive-solid"
                  loading={command.pending}
                  onClick={() => void discard()}
                >
                  {t('discard-confirm')}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {dialogProblem}
            <p>{t('discard-body', { n: live?.versionNo ?? 0 })}</p>
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
