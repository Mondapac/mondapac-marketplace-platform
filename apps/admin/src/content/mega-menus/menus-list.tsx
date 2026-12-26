'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  EmptyState,
  Menu,
  PageHeader,
  toast,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { partsText } from '../../shared/intl.ts';
import {
  ArchiveMenuDialog,
  CreateMenuDialog,
  MakeDefaultDialog,
  RenameMenuDialog,
} from './menu-dialogs.tsx';
import { MENU_SETTINGS_PATH } from './menu-settings-types.ts';
import { shownOnPath } from './menu-tabs.tsx';
import {
  MENUS_PATH,
  type MenuGates,
  type MenuList,
  type MenuRow,
  type MenuStatus,
} from './menu-types.ts';

export function MenuStatusBadges({ status }: { readonly status: MenuStatus }) {
  const t = useTranslations('content.mega-menus.state');
  return (
    <>
      <Badge tone={status === 'draft' ? 'neutral' : 'success'}>
        {t(status === 'draft' ? 'draft' : 'published')}
      </Badge>
      {status === 'changed' ? <Badge tone="attention">{t('changed')}</Badge> : null}
    </>
  );
}

type Dialogue =
  | { readonly kind: 'create' }
  | { readonly kind: 'copy' | 'rename' | 'default' | 'archive'; readonly menu: MenuRow }
  | null;

/** CMS › Mega menus: every menu of the Market. At most 30, so a plain table and no super list. */
export function MenusList({
  list,
  gates,
  csrfToken,
  zone,
}: {
  readonly list: MenuList;
  readonly gates: MenuGates;
  readonly csrfToken: string;
  readonly zone: string;
}) {
  const t = useTranslations('content.mega-menus');
  const locale = useLocale();
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialogue>(null);
  const close = () => setDialog(null);
  const rows = list.items;
  const full = rows.length >= list.limits.menus;
  const fullReason = t('list.full', { max: list.limits.menus });

  const { settings } = list;
  const defaultMenu = rows.find((menu) => menu.isDefault);

  const actionsOf = (menu: MenuRow) => [
    {
      id: 'edit',
      label: gates.canEdit ? t('list.edit') : t('list.view'),
      onSelect: () => router.push(`${MENUS_PATH}/${menu.id}`),
    },
    ...(gates.canEdit
      ? [
          {
            id: 'copy',
            label: t('list.copy'),
            disabled: full,
            ...(full ? { reason: fullReason } : {}),
            onSelect: () => setDialog({ kind: 'copy', menu }),
          },
          {
            id: 'rename',
            label: t('list.rename'),
            onSelect: () => setDialog({ kind: 'rename', menu }),
          },
        ]
      : []),
    {
      id: 'shown-on',
      label: t('list.shown-on'),
      onSelect: () => router.push(shownOnPath(menu.id)),
    },
    ...(gates.canPublish
      ? [
          ...(menu.isDefault
            ? []
            : [
                {
                  id: 'default',
                  label: t('list.make-default'),
                  disabled: menu.status === 'draft',
                  ...(menu.status === 'draft' ? { reason: t('list.publish-first') } : {}),
                  onSelect: () => setDialog({ kind: 'default', menu }),
                },
              ]),
          {
            id: 'archive',
            label: t('list.archive'),
            tone: 'critical' as const,
            disabled: menu.isDefault,
            ...(menu.isDefault ? { reason: t('list.default-stays') } : {}),
            onSelect: () => setDialog({ kind: 'archive', menu }),
          },
        ]
      : []),
  ];
  const shownText = (menu: MenuRow): string => {
    if (!menu.isDefault) {
      return menu.pageCount === 0 ? t('list.not-used') : t('list.pages', { count: menu.pageCount });
    }
    return menu.pageCount === 0
      ? t('list.all-others')
      : t('list.all-others-and', { count: menu.pageCount });
  };
  const newButton = gates.canEdit ? (
    <Button
      softDisabled={full}
      aria-describedby={full ? 'menus-full' : undefined}
      onClick={() => {
        if (!full) setDialog({ kind: 'create' });
      }}
    >
      {t('list.new')}
    </Button>
  ) : null;

  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t('title')} actions={rows.length === 0 ? null : newButton} />
      {rows.length === 0 ? null : (
        <Banner tone="info">
          {settings.enabled
            ? t('list.on', { name: defaultMenu?.name ?? '' })
            : defaultMenu === undefined
              ? t('list.off')
              : t('list.off-default', { name: defaultMenu.name })}{' '}
          <Link className="text-link underline" href={MENU_SETTINGS_PATH}>
            {t('list.open-settings')}
          </Link>
        </Banner>
      )}
      {full ? (
        <p id="menus-full" className="m-0 text-sm text-fg-muted">
          {fullReason}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState
          icon="menu"
          title={t('list.empty')}
          body={t('list.empty-body')}
          action={newButton}
        />
      ) : (
        <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {(['name', 'status', 'items', 'shown-on', 'changed'] as const).map((column) => (
                  <th key={column} scope="col" className="px-4 py-3 text-start font-medium">
                    {t(`list.col.${column}`)}
                  </th>
                ))}
                <th scope="col" className={CARD_TABLE.actionsHead}>
                  {t('list.col.actions')}
                </th>
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {rows.map((menu) => (
                <tr key={menu.id} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <Link
                      className="font-medium break-words text-link underline"
                      href={`${MENUS_PATH}/${menu.id}`}
                    >
                      <bdi>{menu.name}</bdi>
                    </Link>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.status')}>
                    <span className="flex flex-wrap gap-1.5">
                      {menu.isDefault ? <Badge tone="info">{t('list.default')}</Badge> : null}
                      <MenuStatusBadges status={menu.status} />
                    </span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.items')}>
                    {menu.itemCount}
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.shown-on')}>
                    <Link
                      className="text-link underline"
                      href={shownOnPath(menu.id)}
                      aria-label={t('list.shown-on-of', {
                        name: menu.name,
                        pages: shownText(menu),
                      })}
                    >
                      {shownText(menu)}
                    </Link>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('list.col.changed')}>
                    <span>
                      {partsText(
                        [
                          shortInstantInZone(menu.updatedAt, locale, zone, true),
                          menu.updatedBy?.displayName,
                        ].filter((part) => part !== undefined),
                        locale,
                        ', ',
                      )}
                    </span>
                  </td>
                  <td className={CARD_TABLE.actions}>
                    <Menu
                      label={t('list.actions-for', { name: menu.name })}
                      items={actionsOf(menu)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {dialog?.kind === 'create' || dialog?.kind === 'copy' ? (
        <CreateMenuDialog
          source={dialog.kind === 'copy' ? dialog.menu : undefined}
          menus={rows}
          csrfToken={csrfToken}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === 'rename' ? (
        <RenameMenuDialog
          menu={dialog.menu}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => {
            close();
            toast.success(t('rename.done'));
            router.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === 'default' ? (
        <MakeDefaultDialog
          menu={dialog.menu}
          current={defaultMenu?.name ?? null}
          settings={settings}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => {
            close();
            toast.success(t('make-default.done', { name: dialog.menu.name }));
            router.refresh();
          }}
        />
      ) : null}
      {dialog?.kind === 'archive' ? (
        <ArchiveMenuDialog
          menu={dialog.menu}
          canEdit={gates.canEdit}
          csrfToken={csrfToken}
          onClose={close}
          onDone={() => {
            close();
            toast.success(t('archive.done'));
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}
