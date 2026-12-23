import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { MenuEditor } from '../../src/content/mega-menus/menu-editor.tsx';
import { MenusList } from '../../src/content/mega-menus/menus-list.tsx';
import { MenuSettingsPanel } from '../../src/content/mega-menus/settings-panel.tsx';
import type { MenuPages } from '../../src/content/mega-menus/menu-settings-types.ts';
import { ShownOn } from '../../src/content/mega-menus/shown-on.tsx';
import { PageSettings } from '../../src/content/pages/page-settings.tsx';
import { page } from '../../src/content/pages/test-data.ts';
import { LIST, SETTINGS, answerOf, uuid, viewOf } from '../mega-menus-data.ts';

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

/** The screens of the switch, the default menu and the menu of a page. */
function settingsScreen() {
  if (hash.startsWith('settings')) {
    return (
      <MenuSettingsPanel
        initial={
          hash === 'settings-off' ? { ...SETTINGS, enabled: false, defaultMenu: null } : SETTINGS
        }
        canPublish={hash !== 'settings-readonly'}
        csrfToken="c"
      />
    );
  }
  if (hash.startsWith('shown-on')) {
    const menu = hash === 'shown-on-default' ? LIST.items[0]! : LIST.items[1]!;
    return (
      <ShownOn
        menu={{ ...menu, published: view.published }}
        settings={hash === 'shown-on-default' ? { ...SETTINGS, enabled: false } : SETTINGS}
        pages={answerOf(`storefront/admin/mega-menu-settings/pages?menuId=${menu.id}`) as MenuPages}
        access={{ pages: true, sellers: true, brands: true }}
        canPublish
        csrfToken="c"
      />
    );
  }
  if (hash === 'page') {
    return (
      <PageSettings
        page={page({ id: uuid(50), title: 'Weekend barbecue' })}
        canEdit
        menu={{ read: true, publish: true }}
        csrfToken="c"
        zone="Australia/Brisbane"
      />
    );
  }
  return null;
}
const screen = settingsScreen();

createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <div className="mx-auto max-w-[1400px] p-4">
      {screen !== null ? (
        screen
      ) : hash.startsWith('list') ? (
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
