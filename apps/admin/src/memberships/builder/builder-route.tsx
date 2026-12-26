import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AdminShell } from '../../server/admin-shell.tsx';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession, type AdminSession } from '../../server/session.ts';
import { localZone } from '../../shared/format.ts';
import { OverridesSection } from '../overrides-section.tsx';
import {
  MEMBERSHIPS_MANAGE_PERMISSION,
  MEMBERSHIPS_VIEW_PERMISSION,
  OVERRIDES_PATH,
  type Overrides,
} from '../types.ts';
import { libraryIn } from './library-names.ts';
import { LibraryPage } from './library-page.tsx';
import { PlanEditor } from './plan-editor.tsx';
import { ProgramPage } from './program-page.tsx';
import { PlansList, ProgramsList } from './programs-list.tsx';
import { readLanguages, readRefs } from './read-options.ts';
import {
  LIBRARY_API_PATH,
  PLAN_DRAFT_PERMISSION,
  planVersionsApiPath,
  programApiPath,
  PROGRAMS_API_PATH,
  type Library,
  type PlanVersions,
  type Program,
  type Programs,
} from './types.ts';

type Section = 'programs' | 'plans' | 'library';

/** A read for the page: its body, or null when the API could not answer. */
async function read<T>(path: string): Promise<T | null> {
  const answer = await serverGet<T>(path);
  if (answer.kind === 'signed-out') redirect('/session-ended');
  // An unknown id and a program of another Market look the same.
  if (answer.kind === 'not-found') notFound();
  return answer.kind === 'ok' ? answer.body : null;
}

/** The library, with the names of its pieces and fields in the panel's language. */
async function readLibrary(): Promise<Library | null> {
  const library = await read<Library>(LIBRARY_API_PATH);
  if (library === null) return null;
  const names = await getTranslations('memberships.builder.library-names');
  return libraryIn(library, await getLocale(), (key) => (names.has(key) ? names(key) : null));
}

/**
 * The frame of every Memberships page: the session, the read key, the screen. A null screen is a
 * failed read. The draft and manage keys only turn the controls on; the API checks them.
 */
async function builderPage(
  section: Section,
  screen: (gates: {
    readonly session: AdminSession;
    readonly canEdit: boolean;
    readonly canPublish: boolean;
    readonly csrfToken: string;
  }) => Promise<ReactNode | null>,
) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t(`memberships.builder.${section}`);
  const shell = (body: ReactNode) => (
    <AdminShell session={session} activeId={`membership-${section}`} title={title}>
      {body}
    </AdminShell>
  );
  if (!session.permissionKeys.includes(MEMBERSHIPS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('memberships.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const content = await screen({
    session,
    canEdit: session.permissionKeys.includes(PLAN_DRAFT_PERMISSION),
    canPublish: session.permissionKeys.includes(MEMBERSHIPS_MANAGE_PERMISSION),
    csrfToken: session.csrfToken,
  });
  return shell(
    content ?? (
      <>
        <PageHeader title={title} className="mb-4" />
        <LoadError
          message={t('memberships.builder.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </>
    ),
  );
}

export const ProgramsRoute = () =>
  builderPage('programs', async (gates) => {
    const list = await read<Programs>(PROGRAMS_API_PATH);
    return list === null ? null : (
      <ProgramsList programs={list.programs} canEdit={gates.canEdit} csrfToken={gates.csrfToken} />
    );
  });

export const PlansRoute = () =>
  builderPage('plans', async (gates) => {
    const [list, library, overrides] = await Promise.all([
      read<Programs>(PROGRAMS_API_PATH),
      readLibrary(),
      read<Overrides>(OVERRIDES_PATH),
    ]);
    return list === null || library === null ? null : (
      <div className="flex flex-col gap-6">
        <PlansList
          programs={list.programs}
          nameMax={library.limits.nameLength}
          canEdit={gates.canEdit}
          csrfToken={gates.csrfToken}
        />
        <OverridesSection
          initial={overrides}
          canManage={gates.canPublish}
          csrfToken={gates.csrfToken}
          zone={localZone(gates.session.timezone, gates.session.marketTimezone)}
        />
      </div>
    );
  });

export const LibraryRoute = () =>
  builderPage('library', async () => {
    const [list, library] = await Promise.all([read<Programs>(PROGRAMS_API_PATH), readLibrary()]);
    if (library === null) return null;
    // The list has no content, so each program is read; a Market has a handful of them.
    const programs =
      list === null
        ? [null]
        : await Promise.all(list.programs.map(({ id }) => read<Program>(programApiPath(id))));
    return (
      <LibraryPage
        library={library}
        programs={programs.includes(null) ? null : (programs as Program[])}
      />
    );
  });

/** One program (its one-page view), or one of its plans. */
export const ProgramRoute = ({
  programId,
  planId,
  tab,
}: {
  readonly programId: string;
  readonly planId?: string;
  readonly tab: string | null;
}) =>
  builderPage('programs', async ({ session, canEdit, canPublish, csrfToken }) => {
    const [program, library] = await Promise.all([
      read<Program>(programApiPath(programId)),
      readLibrary(),
    ]);
    if (program === null || library === null) return null;
    const refs = await readRefs(program.audience);
    if (planId === undefined) {
      return (
        <ProgramPage
          program={program}
          library={library}
          refs={refs}
          canEdit={canEdit}
          canPublish={canPublish}
          csrfToken={csrfToken}
          initialTab={tab}
        />
      );
    }
    const plan = program.plans.find((each) => each.id === planId);
    if (plan === undefined) notFound();
    const [languages, versions] = await Promise.all([
      readLanguages(library, plan),
      read<PlanVersions>(planVersionsApiPath(plan.id)),
    ]);
    return (
      <PlanEditor
        // A new key after a refresh shows the draft as it is now.
        key={`${plan.id}:${plan.draft?.version ?? 0}:${plan.live?.number ?? 0}`}
        program={program}
        plan={plan}
        library={library}
        refs={refs}
        languages={languages}
        canEdit={canEdit}
        canPublish={canPublish}
        schedule={versions?.schedule ?? null}
        csrfToken={csrfToken}
        zone={localZone(session.timezone, session.marketTimezone)}
        initialTab={tab}
      />
    );
  });
