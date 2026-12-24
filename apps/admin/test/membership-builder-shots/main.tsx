import { Toaster } from '@mondapac/ui';
import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { LibraryPage } from '../../src/memberships/builder/library-page.tsx';
import { PlanEditor } from '../../src/memberships/builder/plan-editor.tsx';
import { ProgramPage } from '../../src/memberships/builder/program-page.tsx';
import { PlansList, ProgramsList } from '../../src/memberships/builder/programs-list.tsx';
import {
  BUYER_CLUB,
  LANGUAGES,
  LIBRARY,
  PROGRAMS,
  REFS,
  SELLER_PLANS,
} from '../membership-builder-data.ts';

// Scenarios (`?s=`): programs, program, plans, library, plan, seller-plan and plan-read; the tab is
// the page's own `?tab=`.
const query = new URLSearchParams(window.location.search);
const scenario = query.get('s') ?? 'programs';
const tab = query.get('tab');
const canEdit = scenario !== 'plan-read';
const gold = BUYER_CLUB.plans.find((plan) => plan.key === 'gold')!;

globalThis.fetch = () =>
  Promise.resolve(
    new Response(JSON.stringify({ code: 'memberships.conflict' }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    }),
  );

const common = { library: LIBRARY, refs: REFS, csrfToken: 'tok', canEdit, initialTab: tab };
const screens: Readonly<Record<string, React.ReactNode>> = {
  programs: <ProgramsList programs={PROGRAMS.programs} canEdit csrfToken="tok" />,
  plans: (
    <PlansList
      programs={PROGRAMS.programs}
      nameMax={LIBRARY.limits.nameLength}
      canEdit
      csrfToken="tok"
    />
  ),
  library: <LibraryPage library={LIBRARY} programs={[BUYER_CLUB, SELLER_PLANS]} />,
  program: <ProgramPage {...common} program={BUYER_CLUB} />,
};

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
    <div className="mx-auto max-w-6xl p-4">
      {screens[scenario] ?? (
        <PlanEditor
          {...common}
          program={scenario === 'seller-plan' ? SELLER_PLANS : BUYER_CLUB}
          plan={scenario === 'seller-plan' ? SELLER_PLANS.plans[1]! : gold}
          languages={LANGUAGES}
          zone="Australia/Brisbane"
        />
      )}
    </div>
    <Toaster labels={{ region: messages.toast.region, close: messages.toast.close }} />
  </NextIntlClientProvider>,
);
