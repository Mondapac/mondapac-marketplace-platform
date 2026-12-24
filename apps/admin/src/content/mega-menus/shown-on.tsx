'use client';

import { BackLink, Badge, Banner, Button, Card, PageHeader, SwitchRow, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { callApi } from '../../api/client.ts';
import { FormSaveBar, useEditorLeaveGuard } from '../../shared/form-save-bar.tsx';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { useDocumentCommand } from '../document-command.ts';
import { AddPagesDialog, type PickAccess } from './add-pages-dialog.tsx';
import { CommandDialog, problemText } from './menu-dialogs.tsx';
import {
  MENU_PAGES_API_PATH,
  MENU_SETTINGS_PATH,
  type MenuPages,
  type MenuSettings,
} from './menu-settings-types.ts';
import { MenuTabs } from './menu-tabs.tsx';
import { MENUS_PATH, type MenuView } from './menu-types.ts';
import { MenuStatusBadges } from './menus-list.tsx';
import {
  addedRow,
  changesOf,
  rebase,
  withCurrentChoice,
  type ShownRow,
} from './shown-on-changes.ts';
import { usePageNames } from './use-page-names.ts';

/** "1 landing page, 2 stores" would hide what moves: the confirmation names up to this many. */
const NAMED_MAX = 10;

/**
 * The Shown on tab of a mega menu: the pages, categories, stores, brands and groups that show it
 * instead of the default menu. Not part of the menu's draft: Save changes the site at once. Giving
 * a page to this menu takes it from the menu it had, which the tab says before and at the save.
 */
export function ShownOn({
  menu,
  settings,
  pages,
  access,
  canPublish,
  csrfToken,
}: {
  readonly menu: Pick<MenuView, 'id' | 'name' | 'status' | 'published'>;
  readonly settings: MenuSettings;
  readonly pages: MenuPages;
  readonly access: PickAccess;
  readonly canPublish: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('content.mega-menus');
  const removal = useConfirmRemove();
  const command = useDocumentCommand<MenuPages>(csrfToken);
  const [saved, setSaved] = useState(pages);
  const [rows, setRows] = useState<readonly ShownRow[]>(pages.items);
  const [dialog, setDialog] = useState<'add' | 'move' | null>(null);
  const [conflict, setConflict] = useState<'merged' | 'unread' | null>(null);
  /** Pages a refused save named: they are gone, or cannot be given a menu. */
  const [refused, setRefused] = useState<readonly string[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const names = usePageNames(rows, access.pages);

  const published = menu.published !== null;
  const isDefault = settings.defaultMenu?.id === menu.id;
  const { perMenu } = settings.choices.limits;
  const changes = changesOf(saved.items, rows, menu.id);
  const dirty = changes.length > 0;
  const leave = useEditorLeaveGuard(dirty, menu.name);
  const locked = !canPublish || command.pending;
  const missing = rows.filter((row) => row.status === 'missing');
  const moving = rows.filter((row) => row.from !== undefined);
  const { problem } = command;
  const menuName = (id: string | null) =>
    id === null ? null : (settings.menus.find((entry) => entry.id === id)?.name ?? t('other-menu'));

  const change = (next: readonly ShownRow[]) => {
    setRows(next);
    setRefused([]);
    command.reset();
  };
  const noteOf = (row: ShownRow): string | null => {
    if (refused.includes(row.target)) return t('shown-on.status.missing');
    if (row.from !== undefined) {
      const from = menuName(row.from);
      return from === null ? t('shown-on.from-none') : t('shown-on.from', { name: from });
    }
    return names.noteOf(row);
  };

  async function save() {
    setDialog(null);
    setConflict(null);
    setRefused([]);
    const result = await command.run('PUT', MENU_PAGES_API_PATH, {
      expectedVersion: saved.version,
      changes,
    });
    if (result === null) return;
    if (result.ok) {
      const now = new Map(result.view.items.map((row) => [row.target, row]));
      const before = new Map(saved.items.map((row) => [row.target, row]));
      // A row is either in the answer (it was changed) or as it was saved before.
      const items = rows.flatMap(({ target }) => now.get(target) ?? before.get(target) ?? []);
      setSaved({ version: result.view.version, items });
      setRows(items);
      toast.success(t('shown-on.saved'));
      return;
    }
    if (result.problem.code === 'validation.failed') {
      setRefused(
        result.problem.fields.flatMap(({ path }) => {
          const index = /^changes\[(\d+)\]\.target$/.exec(path)?.[1];
          return index === undefined ? [] : (changes[Number(index)]?.target ?? []);
        }),
      );
      return;
    }
    if (result.problem.code !== 'storefront.conflict') return;
    // Another admin saved first: this admin's edits stay, on top of what is saved now.
    const fresh = await callApi<MenuPages>('GET', `${MENU_PAGES_API_PATH}?menuId=${menu.id}`);
    if (!fresh.ok) {
      setConflict('unread');
      return;
    }
    const next = rebase(saved.items, rows, fresh.body.items);
    // Another menu may have taken a page added here: the confirmation must name that menu.
    const known = new Set(fresh.body.items.map((row) => row.target));
    const added = next.map((row) => row.target).filter((target) => !known.has(target));
    let current: MenuPages['items'] = [];
    if (added.length > 0) {
      const read = await callApi<MenuPages>(
        'GET',
        `${MENU_PAGES_API_PATH}?targets=${added.join(',')}`,
      );
      if (!read.ok) {
        setConflict('unread');
        return;
      }
      current = read.body.items;
    }
    // The older of the two versions stays: a change between the reads is a conflict again.
    setRows(withCurrentChoice(next, new Set(added), current));
    setSaved(fresh.body);
    setConflict('merged');
    command.reset();
  }

  const refusal =
    problem === null
      ? null
      : problem.code === 'validation.failed'
        ? t(refused.length > 0 ? 'shown-on.refused-pages' : 'refused.other')
        : problem.code === 'storefront.conflict'
          ? conflict === 'unread'
            ? t('shown-on.conflict-unread')
            : null
          : problemText(problem, t);

  return (
    <div className="flex flex-col gap-4">
      {leave}
      {removal.dialog}
      <div>
        <BackLink href={MENUS_PATH} label={t('back')} />
        <PageHeader
          title={menu.name}
          badges={
            <>
              {isDefault ? <Badge tone="info">{t('list.default')}</Badge> : null}
              <MenuStatusBadges status={menu.status} />
            </>
          }
        />
      </div>
      <MenuTabs menuId={menu.id} active="shown-on" />
      {canPublish ? null : <Banner tone="info">{t('shown-on.read-only')}</Banner>}
      {canPublish && !published ? (
        <Banner tone="attention">{t('shown-on.publish-first')}</Banner>
      ) : null}
      {settings.enabled ? null : (
        <Banner tone="info">
          {t('shown-on.off')}{' '}
          <Link className="text-link underline" href={MENU_SETTINGS_PATH}>
            {t('list.open-settings')}
          </Link>
        </Banner>
      )}
      {conflict === 'merged' ? (
        <Banner tone="attention">{t('shown-on.conflict-merged')}</Banner>
      ) : null}
      {refusal === null ? null : <Banner tone="critical">{refusal}</Banner>}
      <form
        noValidate
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (!dirty || locked) return;
          if (moving.length > 0) setDialog('move');
          else void save();
        }}
      >
        <Card title={t('shown-on.title')}>
          <div ref={list} className="flex min-w-0 flex-col gap-3">
            <p className="m-0 text-sm text-fg-muted">
              {isDefault ? t('shown-on.about-default') : t('shown-on.about')}{' '}
              {t('shown-on.of-max', { count: rows.length, max: perMenu })}
            </p>
            {canPublish ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  data-empty-focus
                  disabled={locked || !published || rows.length >= perMenu}
                  onClick={() => setDialog('add')}
                >
                  {t('shown-on.add')}
                </Button>
                {missing.length > 0 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={locked}
                    onClick={() =>
                      removal.ask({
                        what: { name: t('shown-on.missing-pages', { count: missing.length }) },
                        effect: 'save',
                        onConfirm: () => change(rows.filter((row) => row.status !== 'missing')),
                      })
                    }
                  >
                    {t('shown-on.remove-missing', { count: missing.length })}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {rows.length === 0 ? (
              <p className="m-0 text-sm text-fg-muted">
                {isDefault ? t('shown-on.empty-default') : t('shown-on.empty')}
              </p>
            ) : (
              <PickedList
                ordered={false}
                detailed
                removable={canPublish}
                confirmRemoval="save"
                disabled={locked}
                emptyFocus={list}
                rows={rows.map((row) => {
                  const note = noteOf(row);
                  return {
                    value: row.target,
                    label: names.nameOf(row),
                    description: names.detailOf(row),
                    ...(note === null ? {} : { note }),
                  };
                })}
                body={(target) => {
                  const row = rows.find((entry) => entry.target === target);
                  if (row?.kind !== 'category') return null;
                  const before = saved.items.find((entry) => entry.target === target);
                  const option = (key: 'includeSubcategories' | 'includeProducts') => (
                    <SwitchRow
                      label={t(`shown-on.${key}`)}
                      checked={row[key]}
                      changed={before !== undefined && before[key] !== row[key]}
                      disabled={locked || row.status === 'missing'}
                      onCheckedChange={(on) =>
                        change(
                          rows.map((entry) =>
                            entry.target === target ? { ...entry, [key]: on } : entry,
                          ),
                        )
                      }
                    />
                  );
                  return (
                    <div
                      role="group"
                      aria-label={names.nameOf(row)}
                      className="flex max-w-md flex-col gap-1 py-1"
                    >
                      {option('includeSubcategories')}
                      {option('includeProducts')}
                    </div>
                  );
                }}
                onChange={(targets) => change(rows.filter((row) => targets.includes(row.target)))}
              />
            )}
          </div>
        </Card>
        {canPublish ? (
          <FormSaveBar
            dirty={dirty}
            saving={command.pending}
            note={t(settings.enabled ? 'shown-on.at-once' : 'shown-on.at-once-off')}
            onDiscard={() => {
              change(saved.items);
              setConflict(null);
            }}
          />
        ) : null}
      </form>
      {dialog === 'add' ? (
        <AddPagesDialog
          room={perMenu - rows.length}
          taken={rows.map((row) => row.target)}
          groups={settings.choices.groups}
          access={access}
          csrfToken={csrfToken}
          onClose={() => setDialog(null)}
          onAdd={(picked) => {
            const back = new Map(saved.items.map((row) => [row.target, row]));
            change([
              ...rows,
              // A page removed here and added again is the saved row.
              ...picked.map(
                ({ target, name, current }): ShownRow =>
                  back.get(target) ??
                  addedRow(
                    target,
                    menu.id,
                    name,
                    current?.menuId === menu.id ? undefined : current,
                  ),
              ),
            ]);
            setDialog(null);
          }}
        />
      ) : null}
      {dialog === 'move' ? (
        <CommandDialog
          title={t('shown-on.move-title', { count: moving.length })}
          confirm={t('shown-on.move-confirm')}
          pending={command.pending}
          problem={null}
          onClose={() => setDialog(null)}
          onConfirm={() => void save()}
        >
          <p className="m-0">{t('shown-on.move-body', { name: menu.name })}</p>
          <ul className="m-0 list-disc ps-5">
            {moving.slice(0, NAMED_MAX).map((row) => (
              <li key={row.target} className="break-words">
                {t('shown-on.move-row', {
                  page: names.nameOf(row),
                  menu: menuName(row.from ?? null) ?? t('shown-on.no-menu'),
                })}
              </li>
            ))}
            {moving.length > NAMED_MAX ? (
              <li>{t('shown-on.and-more', { count: moving.length - NAMED_MAX })}</li>
            ) : null}
          </ul>
        </CommandDialog>
      ) : null}
    </div>
  );
}
