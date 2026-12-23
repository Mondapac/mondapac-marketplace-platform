'use client';

import { Banner, Button, Card, Dialog, Select, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { useDocumentCommand } from '../document-command.ts';
import {
  MENU_PAGES_API_PATH,
  MENU_SETTINGS_API_PATH,
  type MenuPages,
  type MenuSettings,
} from '../mega-menus/menu-settings-types.ts';
import type { PageMenuTargets } from './page-menu.ts';

/** The values of the choice that are no menu id. */
const DEFAULT = 'default';
const NONE = 'none';

interface Loaded {
  readonly settings: MenuSettings;
  readonly pages: MenuPages;
}

/**
 * The mega menu of this page, beside its settings: the default menu, a published one or none. It is
 * not part of the page's draft; Change saves at once. The same choice as the menu's Shown on tab.
 */
export function PageMenuCard({
  targets,
  canChange,
  csrfToken,
}: {
  readonly targets: PageMenuTargets;
  readonly canChange: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('content.pages.menu');
  const command = useDocumentCommand<MenuPages>(csrfToken);
  const [loaded, setLoaded] = useState<Loaded | 'loading' | 'failed'>('loading');
  const [choice, setChoice] = useState<string | null>(null);
  const [moved, setMoved] = useState(false);

  async function read(): Promise<Loaded | null> {
    const wanted = [targets.own, ...(targets.group === null ? [] : [targets.group])];
    const [settings, pages] = await Promise.all([
      callApi<MenuSettings>('GET', MENU_SETTINGS_API_PATH),
      callApi<MenuPages>('GET', `${MENU_PAGES_API_PATH}?targets=${wanted.join(',')}`),
    ]);
    return settings.ok && pages.ok ? { settings: settings.body, pages: pages.body } : null;
  }
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void read().then((next) => {
      if (live) setLoaded(next ?? 'failed');
    });
    return () => {
      live = false;
    };
  }, [targets.own, attempt]);

  if (typeof loaded === 'string') {
    return (
      <Card title={t('title')}>
        <p className="m-0 text-sm text-fg-muted" role={loaded === 'failed' ? 'alert' : undefined}>
          {t(loaded)}
        </p>
        {loaded === 'failed' ? (
          <div>
            <Button
              variant="secondary"
              onClick={() => {
                setLoaded('loading');
                setAttempt((n) => n + 1);
              }}
            >
              {t('retry')}
            </Button>
          </div>
        ) : null}
      </Card>
    );
  }

  const { settings, pages } = loaded;
  const rowOf = (target: string | null) => pages.items.find((row) => row.target === target) ?? null;
  const own = rowOf(targets.own);
  const group = rowOf(targets.group);
  const nameOf = (menuId: string | null): string =>
    menuId === null
      ? t('none')
      : (settings.menus.find((menu) => menu.id === menuId)?.name ?? t('unknown'));
  // Without a choice of its own a page follows its group, then the default menu.
  const inherited =
    group !== null
      ? t(`group.${targets.group === 'group:all-help-pages' ? 'help' : 'landing'}`, {
          name: nameOf(group.menuId),
        })
      : settings.defaultMenu === null
        ? t('default-empty')
        : t('default', { name: settings.defaultMenu.name });
  const current = own === null ? DEFAULT : (own.menuId ?? NONE);
  const { problem } = command;

  const close = () => {
    setChoice(null);
    setMoved(false);
    command.reset();
  };
  async function save(next: string) {
    if (next === current) {
      close();
      return;
    }
    setMoved(false);
    const result = await command.run('PUT', MENU_PAGES_API_PATH, {
      expectedVersion: pages.version,
      changes: [
        {
          target: targets.own,
          choice: next === DEFAULT ? null : { menuId: next === NONE ? null : next },
        },
      ],
    });
    if (result === null) return;
    if (result.ok) {
      setLoaded({
        settings,
        pages: {
          version: result.view.version,
          items: [...pages.items.filter((row) => row.target !== targets.own), ...result.view.items],
        },
      });
      toast.success(t('saved'));
      setChoice(null);
      return;
    }
    // Something changed first (a menu, the default, this page): read it again and keep the choice.
    if (['storefront.conflict', 'validation.failed'].includes(result.problem.code)) {
      const fresh = await read();
      if (fresh === null) return;
      command.reset();
      setLoaded(fresh);
      setMoved(true);
      if (![DEFAULT, NONE].includes(next) && !fresh.settings.menus.some(({ id }) => id === next)) {
        setChoice(DEFAULT);
      }
    }
  }

  return (
    <Card title={t('title')}>
      <p className="m-0 text-sm break-words text-fg">
        {own === null ? inherited : nameOf(own.menuId)}
      </p>
      <p className="m-0 text-sm text-fg-muted">{settings.enabled ? t('at-once') : t('off')}</p>
      {canChange ? (
        <div>
          <Button
            variant="secondary"
            aria-label={t('change-label')}
            onClick={() => setChoice(current)}
          >
            {t('change')}
          </Button>
        </div>
      ) : null}
      {choice === null ? null : (
        <Dialog
          open
          title={t('dialog')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button loading={command.pending} onClick={() => void save(choice)}>
                {t('save')}
              </Button>
            </>
          }
        >
          <div className="flex min-w-0 flex-col gap-3">
            {moved ? <Banner tone="attention">{t('moved')}</Banner> : null}
            {problem === null ? null : (
              <Banner tone="critical">
                {t(
                  problem.status === 403
                    ? 'refused.denied'
                    : problem.code === 'storefront.mega-menu-pages-full'
                      ? 'refused.full'
                      : problem.code === 'network'
                        ? 'refused.network'
                        : 'refused.other',
                )}
              </Banner>
            )}
            <Select
              label={t('title')}
              value={choice}
              help={settings.enabled ? t('at-once') : t('off')}
              disabled={command.pending}
              options={[
                { value: DEFAULT, label: inherited },
                ...settings.menus.map((menu) => ({ value: menu.id, label: menu.name })),
                { value: NONE, label: t('none') },
              ]}
              onChange={(event) => setChoice(event.target.value)}
            />
          </div>
        </Dialog>
      )}
    </Card>
  );
}
