import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { BrowseMenuEditor } from '../../src/content/site-menus/browse-menu-editor.tsx';
import { LeftMenuEditor } from '../../src/content/site-menus/left-menu-editor.tsx';
import { SiteMenusList } from '../../src/content/site-menus/site-menus-list.tsx';
import { LIST, answerOf, browseViewOf, viewOf } from '../site-menus-data.ts';

const hash = window.location.hash.slice(1);
const canEdit = !hash.endsWith('readonly');
const browse = hash.startsWith('browse');
const view = browse ? browseViewOf() : viewOf();

window.fetch = ((input: string) =>
  Promise.resolve(
    new Response(JSON.stringify(answerOf(input.replace(/^\/api\//, '')) ?? view), { status: 200 }),
  )) as typeof fetch;

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-[1400px] p-4">
      {hash === 'list' ? (
        <SiteMenusList list={LIST} zone="Australia/Brisbane" megaMenusLink />
      ) : browse ? (
        <BrowseMenuEditor
          view={browseViewOf()}
          gates={{ canEdit, canPublish: canEdit }}
          csrfToken="c"
          zone="Australia/Brisbane"
          megaMenusLink
        />
      ) : (
        <LeftMenuEditor
          view={viewOf()}
          gates={{ canEdit, canPublish: canEdit }}
          csrfToken="c"
          zone="Australia/Brisbane"
          megaMenusLink
        />
      )}
    </div>
  </NextIntlClientProvider>,
);
