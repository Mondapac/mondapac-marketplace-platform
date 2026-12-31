import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { IntegrityView } from '../../src/audit-integrity/integrity-view.tsx';
import type { CheckDetail, CheckRow, IntegrityStatus } from '../../src/audit-integrity/types.ts';

const scene = new URLSearchParams(location.search).get('scene') ?? 'good';
const id = (n: number) => `01990000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const row = (n: number, minutes: number, over: Partial<CheckRow> = {}): CheckRow => ({
  id: id(n),
  kind: 'incremental',
  trigger: 'schedule',
  requestedBy: null,
  requestedByName: null,
  startedAt: ago(minutes),
  finishedAt: ago(minutes - 0.6),
  state: 'complete',
  result: 'nothing-found',
  sealsChecked: 312,
  findings: 0,
  anchors: 'recent',
  ...over,
});
const full = { kind: 'full', sealsChecked: 48_213, anchors: 'read' } as const;
const rows = [
  row(1, 21),
  row(2, 81, {
    ...full,
    trigger: 'request',
    requestedByName: 'Sara Ahmadi',
    result: 'problem-found',
    findings: 3,
  }),
  row(3, 141, { state: 'failed', result: 'not-finished', sealsChecked: null, findings: null }),
  row(4, 201),
  row(5, 261, full),
];
const good: IntegrityStatus = {
  state: 'nothing-found',
  last: rows[0]!,
  lastComplete: rows[0]!,
  lastCompleteFull: rows[4]!,
  openRequest: null,
  nextRequestAt: null,
  openFindings: { s1: 0, s2: 0, s3: 0 },
  foundByCheck: false,
  overdue: false,
  sealing: { state: 'up-to-date', lastSealedAt: ago(1), waiting: 3, oldestWaitingAt: ago(4) },
  outsideCopy: { state: 'not-set-up', lastComparedAt: null },
};
const states: Readonly<Record<string, IntegrityStatus>> = {
  good,
  asked: {
    ...good,
    openRequest: { requestedBy: id(9), requestedAt: ago(0) },
    nextRequestAt: ago(-60),
    outsideCopy: { state: 'matches', lastComparedAt: ago(21) },
  },
  bad: {
    ...good,
    state: 'findings',
    nextRequestAt: ago(-42),
    openFindings: { s1: 2, s2: 1, s3: 0 },
    foundByCheck: true,
    sealing: { state: 'behind', lastSealedAt: ago(93), waiting: 1000, oldestWaitingAt: ago(90) },
    outsideCopy: { state: 'mismatch', lastComparedAt: ago(81) },
  },
  small: {
    ...good,
    state: 'findings',
    openFindings: { s1: 0, s2: 0, s3: 1 },
    foundByCheck: true,
  },
  sealer: {
    ...good,
    state: 'findings',
    openFindings: { s1: 0, s2: 1, s3: 0 },
    sealing: { state: 'stopped', lastSealedAt: ago(93), waiting: 41, oldestWaitingAt: ago(90) },
  },
  dead: {
    ...good,
    state: 'overdue',
    overdue: true,
    last: { ...rows[0]!, state: 'running', startedAt: ago(300), finishedAt: null },
    lastComplete: { ...rows[0]!, id: id(8), startedAt: ago(360) },
    openRequest: { requestedBy: id(9), requestedAt: ago(12) },
  },
  unfinished: { ...good, state: 'unfinished', last: { ...rows[2]!, startedAt: ago(20) } },
  never: {
    ...good,
    state: 'never',
    last: null,
    lastComplete: null,
    lastCompleteFull: null,
    sealing: { state: 'never', lastSealedAt: null, waiting: 0, oldestWaitingAt: null },
  },
};
const finding = {
  chainSeq: '47118',
  auditLogId: id(30),
  open: true,
  foundHere: true,
  firstSeenAt: ago(81),
  lastSeenAt: ago(21),
  alertId: id(40),
};
const detail: CheckDetail = {
  ...rows[1]!,
  fromSeq: '1',
  pinnedHead: '48213',
  found: [
    { ...finding, id: id(20), type: 'row-mismatch', severity: 's1' },
    { ...finding, id: id(21), type: 'anchor-mismatch', severity: 's1', auditLogId: null },
    {
      ...finding,
      id: id(22),
      type: 'seal-lagging',
      severity: 's2',
      chainSeq: null,
      auditLogId: null,
      open: false,
      foundHere: false,
      firstSeenAt: ago(200),
    },
  ],
  foundTotal: 3,
};
window.fetch = ((input: string) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  const answer = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  if (path === 'security/admin/audit-integrity') return answer(states[scene]);
  if (path === 'security/admin/audit-integrity/checks')
    return answer({
      items: scene === 'never' ? [] : rows,
      total: scene === 'never' ? 0 : rows.length,
      page: 1,
      pageSize: 25,
      paging: 'pages',
      hasNext: false,
    });
  if (path.startsWith('security/admin/audit-integrity/checks/')) return answer(detail);
  if (path.startsWith('lists/')) return answer({ items: [], canShare: true });
  return answer({}, 404);
}) as typeof window.fetch;

if (new URLSearchParams(location.search).get('dir') === 'rtl') document.documentElement.dir = 'rtl';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <main className="mx-auto max-w-[1200px] p-4 sm:p-6">
      <IntegrityView
        status={states[scene] ?? null}
        search={location.search.slice(1)}
        permissionKeys={[
          'security.audit-integrity.view',
          'security.audit-integrity.run',
          'security.audit-log.view',
          'security.centre.view',
        ]}
        zone="Australia/Brisbane"
        paging="pages"
        accountId="a"
        marketId="AU"
        csrfToken="t"
      />
    </main>
  </NextIntlClientProvider>,
);
