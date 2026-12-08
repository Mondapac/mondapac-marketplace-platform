import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import {
  SELLER_TASKS_PATH,
  mayHaveTasks,
  type WorkQueueAnswer,
} from '../../../src/work-queue/queues.ts';
import { TasksList } from '../../../src/work-queue/tasks-list.tsx';
import { isTasksView } from '../../../src/work-queue/tasks-view.ts';
import { SETUP_ROOT } from '../../../src/setup/steps.ts';
import { SellerShell } from '../../../src/server/seller-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('tasks.title') };
}

/**
 * Today's tasks (needs-action v2, phase 2): every task the store has, read once from
 * `GET dashboard/seller/tasks`. A link may open a view (`?view=critical|today|review|all`).
 * The API always counts the session's own store; the page only asks when the member holds a
 * task's key, else it says there is no access.
 */
export default async function TasksPage({
  searchParams,
}: {
  readonly searchParams: Promise<{ readonly view?: string | readonly string[] }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  if (gate.session.sellerAccessState !== 'approved') redirect(SETUP_ROOT);
  const title = t('tasks.title');
  const asked = (await searchParams).view;
  const view = isTasksView(asked) ? asked : 'needs-action';
  const answer = mayHaveTasks(gate.session.permissionKeys)
    ? await serverGet<WorkQueueAnswer>(SELLER_TASKS_PATH)
    : ({ kind: 'forbidden' } as const);
  if (answer.kind === 'signed-out') redirect('/session-ended');
  let body: React.ReactNode;
  if (answer.kind === 'forbidden') {
    body = (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-line p-6">
        <PageHeader title={t('tasks.page.no-access.title')} />
        <p className="text-fg-muted">{t('tasks.page.no-access.body')}</p>
      </div>
    );
  } else if (answer.kind !== 'ok') {
    body = (
      <>
        <PageHeader title={title} className="mb-4" />
        <LoadError className="" message={t('tasks.page.error')} retryLabel={t('load.retry')} />
      </>
    );
  } else {
    body = (
      <>
        <PageHeader title={title} className="mb-4" />
        <TasksList answer={answer.body} initialView={view} />
      </>
    );
  }
  return (
    <SellerShell session={gate.session} activeId="s_tasks" title={title}>
      {body}
    </SellerShell>
  );
}
