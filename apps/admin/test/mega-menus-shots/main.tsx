import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { MenuEditor } from '../../src/content/mega-menus/menu-editor.tsx';
import { MenusList } from '../../src/content/mega-menus/menus-list.tsx';
import { LIST, answerOf, viewOf } from '../mega-menus-data.ts';

const hash = window.location.hash.slice(1);
const canEdit = hash !== 'readonly';
const gates = { canEdit, canPublish: canEdit, canUpload: canEdit };
const view = viewOf(
  hash === 'missing'
    ? {
        status: 'draft',
        published: null,
        versions: [],
        missing: [{ path: 'items[1].panel.tiles', code: 'incomplete' }],
        blockedFields: ['items[0].panel.columns[2].links[0].label'],
      }
    : {},
);

window.fetch = ((input: string) =>
  Promise.resolve(
    new Response(JSON.stringify(answerOf(input.replace(/^\/api\//, '')) ?? view), { status: 200 }),
  )) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-[1400px] p-4">
      {hash.startsWith('list') ? (
        <MenusList
          list={hash === 'list-empty' ? { ...LIST, items: [] } : LIST}
          gates={gates}
          csrfToken="c"
          zone="Australia/Brisbane"
        />
      ) : (
        <MenuEditor
          view={view}
          gates={gates}
          csrfToken="c"
          zone="Australia/Brisbane"
          marketId="AU"
        />
      )}
    </div>
  </NextIntlClientProvider>,
);
