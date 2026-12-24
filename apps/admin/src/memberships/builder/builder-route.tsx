import { LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { AdminShell } from '../../server/admin-shell.tsx';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession, type AdminSession } from '../../server/session.ts';
import { displayZone } from '../../shared/format.ts';
import { MEMBERSHIPS_VIEW_PERMISSION } from '../types.ts';
import { LibraryPage } from './library-page.tsx';
import { PlanEditor } from './plan-editor.tsx';
import { ProgramPage } from './program-page.tsx';
import { PlansList, ProgramsList } from './programs-list.tsx';
import { readLanguages, readRefs } from './read-options.ts';
import {
  LIBRARY_API_PATH,
  PLAN_DRAFT_PERMISSION,
  programApiPath,
  PROGRAMS_API_PATH,
  type Library,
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

/**
 * The frame of every Memberships page: the session, the read key, the screen. A null screen is a
 * failed read. The draft key only turns the controls on; the API checks it.
 */
async function builderPage(
  section: Section,
  screen: (gates: {
    readonly session: AdminSession;
    readonly canEdit: boolean;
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
    const [list, library] = await Promise.all([
      read<Programs>(PROGRAMS_API_PATH),
      read<Library>(LIBRARY_API_PATH),
    ]);
    return list === null || library === null ? null : (
      <PlansList
        programs={list.programs}
        nameMax={library.limits.nameLength}
        canEdit={gates.canEdit}
        csrfToken={gates.csrfToken}
      />
    );
  });

export const LibraryRoute = () =>
  builderPage('library', async () => {
    const [list, library] = await Promise.all([
      read<Programs>(PROGRAMS_API_PATH),
      read<Library>(LIBRARY_API_PATH),
    ]);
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
  builderPage('programs', async ({ session, canEdit, csrfToken }) => {
    const [program, library] = await Promise.all([
      read<Program>(programApiPath(programId)),
      read<Library>(LIBRARY_API_PATH),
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
          csrfToken={csrfToken}
          initialTab={tab}
        />
      );
    }
    const plan = program.plans.find((each) => each.id === planId);
    if (plan === undefined) notFound();
    return (
      <PlanEditor
        // A new key after a refresh shows the draft as it is now.
        key={`${plan.id}:${plan.draft?.version ?? 0}:${plan.live?.number ?? 0}`}
        program={program}
        plan={plan}
        library={library}
        refs={refs}
        languages={await readLanguages(library, plan)}
        canEdit={canEdit}
        csrfToken={csrfToken}
        zone={displayZone(session.timezone)}
        initialTab={tab}
      />
    );
  });
