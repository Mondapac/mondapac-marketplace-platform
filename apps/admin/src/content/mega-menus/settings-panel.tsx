'use client';

import {
  Banner,
  Button,
  Dialog,
  LinkButton,
  SaveBar,
  SettingRow,
  SettingSelect,
  SettingSwitch,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { SettingsConflictView } from '../../settings/conflict-view.tsx';
import { useSettingsChrome } from '../../settings/settings-chrome.ts';
import { listText } from '../../shared/intl.ts';
import { useDocumentCommand } from '../document-command.ts';
import {
  MENU_PAGES_API_PATH,
  MENU_SETTINGS_API_PATH,
  type MenuPageRow,
  type MenuPages,
  type MenuSettings,
} from './menu-settings-types.ts';
import { MENUS_PATH } from './menu-types.ts';
import { usePageNames } from './use-page-names.ts';

const P = 'mega-menu-settings';
export const SWITCH_ID = 'mega-menu-enabled';
export const DEFAULT_ID = 'mega-menu-default';

interface Draft {
  readonly enabled: boolean;
  /** '' while there is none. */
  readonly defaultMenuId: string;
}
type FieldError = 'required' | 'gone';

const toDraft = (settings: MenuSettings): Draft => ({
  enabled: settings.enabled,
  defaultMenuId: settings.defaultMenu?.id ?? '',
});
const versionOf = (settings: MenuSettings) => settings.version;
async function reload(): Promise<MenuSettings | null> {
  const fresh = await callApi<MenuSettings>('GET', MENU_SETTINGS_API_PATH);
  return fresh.ok ? fresh.body : null;
}

/**
 * Settings › Storefront › Mega menu: the switch that shows the bar under the header, and the menu
 * of every page that has none of its own. Turning it on needs a published default menu; a save that
 * turns it on or off asks first, because buyers see it at once.
 */
export function MenuSettingsPanel({
  initial,
  canPublish,
  csrfToken,
}: {
  readonly initial: MenuSettings;
  readonly canPublish: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const chrome = useSettingsChrome();
  const command = useDocumentCommand<MenuSettings>(csrfToken);
  const [error, setError] = useState<FieldError | null>(null);
  const [attempts, setAttempts] = useState(0);
  const [unread, setUnread] = useState(false);
  const [asking, setAsking] = useState(false);

  const nameOf = (settings: MenuSettings, id: string): string =>
    id === ''
      ? t(`${P}.default.none`)
      : (settings.menus.find((menu) => menu.id === id)?.name ??
        (settings.defaultMenu?.id === id ? settings.defaultMenu.name : t(`${P}.default.gone`)));
  const form = useSettingsForm<MenuSettings, Draft>({
    initial,
    toDraft,
    versionOf,
    reload,
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      const state = (on: boolean) => t(`${P}.enabled.${on ? 'on' : 'off'}`);
      return [
        ...(before.enabled === draft.enabled
          ? []
          : [
              {
                key: 'enabled',
                label: t(`${P}.enabled.label`),
                saved: state(before.enabled),
                yours: state(draft.enabled),
              },
            ]),
        ...(before.defaultMenuId === draft.defaultMenuId
          ? []
          : [
              {
                key: 'defaultMenuId',
                label: t(`${P}.default.label`),
                saved: nameOf(saved, before.defaultMenuId),
                yours: nameOf(saved, draft.defaultMenuId),
              },
            ]),
      ];
    },
  });
  const { saved, draft } = form;
  const changed = (key: string) => form.changes.some((change) => change.key === key);
  const noMenus = saved.menus.length === 0;
  const { problem } = command;

  const fail = (code: FieldError) => {
    setError(code);
    setAttempts((n) => n + 1);
  };
  const edit = (patch: Partial<Draft>) => {
    form.setDraft((current) => ({ ...current, ...patch }));
    setError(null);
  };
  function discard() {
    form.discard();
    setError(null);
    setUnread(false);
    command.reset();
  }
  function submit() {
    if (!form.dirty || form.saving) return;
    if (draft.enabled && draft.defaultMenuId === '') {
      fail('required');
      return;
    }
    if (changed('enabled')) setAsking(true);
    else void save();
  }

  async function save() {
    setAsking(false);
    setError(null);
    setUnread(false);
    const result = await form.run(async (expectedVersion): Promise<SaveResult<MenuSettings>> => {
      const answer = await command.run('PUT', MENU_SETTINGS_API_PATH, {
        expectedVersion,
        enabled: draft.enabled,
        defaultMenuId: draft.defaultMenuId === '' ? null : draft.defaultMenuId,
      });
      if (answer?.ok === true) return { status: 'saved', saved: answer.view };
      if (answer?.problem.code === 'storefront.conflict') return { status: 'conflict' };
      if (answer?.problem.code === 'validation.failed') {
        fail(answer.problem.fields.some(({ code }) => code === 'required') ? 'required' : 'gone');
      }
      return { status: 'failed' };
    });
    if (result.status === 'saved') toast.success(t(`${P}.saved`));
    else if (result.status === 'conflict') setUnread(result.reloaded === false);
  }

  const failure =
    problem === null || problem.code === 'validation.failed'
      ? null
      : problem.code === 'storefront.conflict'
        ? unread
          ? t(`${P}.error.conflict`)
          : null
        : t(
            `${P}.error.${problem.status === 403 ? 'denied' : problem.code === 'network' ? 'network' : 'other'}`,
          );
  const errorText = error === null ? undefined : t(`${P}.error.${error}`);
  const banners = [
    canPublish ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    errorText === undefined ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: 1 })}
        items={[{ id: `setting-${DEFAULT_ID}`, label: t(`${P}.default.label`), reason: errorText }]}
        focusSignal={attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    failure === null ? null : (
      <Banner key="failure" tone="critical">
        {failure}
      </Banner>
    ),
  ].filter((node) => node !== null);

  return (
    <SettingsPage
      title={t(`${P}.title`)}
      actions={
        <LinkButton variant="secondary" href={MENUS_PATH}>
          {t(`${P}.manage`)}
        </LinkButton>
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canPublish ? submit : undefined}
      dirty={canPublish && form.dirty}
      dirtyCount={form.count}
      leave={chrome.leave}
      saveBar={
        canPublish ? (
          <SaveBar
            {...chrome.saveBar({
              count: form.count,
              errorCount: error === null ? 0 : 1,
              saving: form.saving,
              onDiscard: discard,
            })}
          />
        ) : null
      }
      overlay={
        asking ? (
          <Dialog
            open
            title={t(`${P}.confirm.${draft.enabled ? 'on' : 'off'}-title`)}
            onClose={() => setAsking(false)}
            actions={
              <>
                <Button variant="secondary" onClick={() => setAsking(false)}>
                  {t(`${P}.confirm.cancel`)}
                </Button>
                <Button onClick={() => void save()}>
                  {t(`${P}.confirm.${draft.enabled ? 'on' : 'off'}`)}
                </Button>
              </>
            }
          >
            <p className="m-0">
              {draft.enabled
                ? t(`${P}.confirm.on-body`, { name: nameOf(saved, draft.defaultMenuId) })
                : t(`${P}.confirm.off-body`)}
            </p>
          </Dialog>
        ) : null
      }
    >
      <SettingsSection title={t(`${P}.section`)}>
        <SettingRow
          settingId={SWITCH_ID}
          label={t(`${P}.enabled.label`)}
          help={t(`${P}.enabled.help`)}
          changed={changed('enabled')}
          disabled={!canPublish}
        >
          <SettingSwitch
            name={SWITCH_ID}
            onText={t(`${P}.enabled.on`)}
            offText={t(`${P}.enabled.off`)}
            checked={draft.enabled}
            onCheckedChange={(enabled) => edit({ enabled })}
          />
        </SettingRow>
        <SettingRow
          id={`setting-${DEFAULT_ID}`}
          settingId={DEFAULT_ID}
          label={t(`${P}.default.label`)}
          help={noMenus ? t(`${P}.default.no-menus`) : t(`${P}.default.help`)}
          error={errorText}
          changed={changed('defaultMenuId')}
          disabled={!canPublish || noMenus}
        >
          <SettingSelect
            name={DEFAULT_ID}
            value={draft.defaultMenuId}
            onChange={(event) => edit({ defaultMenuId: event.target.value })}
            options={[
              { value: '', label: t(`${P}.default.none`) },
              ...saved.menus.map((menu) => ({ value: menu.id, label: menu.name })),
            ]}
          />
        </SettingRow>
      </SettingsSection>
      <SettingsSection title={t(`${P}.pages.title`)} description={t(`${P}.pages.about`)}>
        <div className="flex flex-col gap-1 px-5 py-4 text-sm">
          {saved.menus
            .filter((menu) => menu.pageCount > 0)
            .map((menu) => (
              <p key={menu.id} className="m-0">
                <Link className="text-link underline" href={`${MENUS_PATH}/${menu.id}/shown-on`}>
                  <bdi>{menu.name}</bdi>
                </Link>{' '}
                {t(`${P}.pages.count`, { count: menu.pageCount })}
              </p>
            ))}
          {saved.noMenuPageCount > 0 ? <NoMenuPages count={saved.noMenuPageCount} /> : null}
          {saved.noMenuPageCount === 0 && saved.menus.every((menu) => menu.pageCount === 0) ? (
            <p className="m-0 text-fg-muted">{t(`${P}.pages.empty`)}</p>
          ) : null}
        </div>
      </SettingsSection>
    </SettingsPage>
  );
}

/** The pages that were given "No mega menu", by name; only their count while they are not read. */
function NoMenuPages({ count }: { readonly count: number }) {
  const locale = useLocale();
  const t = useTranslations(P);
  const [rows, setRows] = useState<readonly MenuPageRow[]>([]);
  // Names come with the read; a landing page that is not live has a short id here.
  const names = usePageNames(rows, false);
  useEffect(() => {
    let live = true;
    void callApi<MenuPages>('GET', `${MENU_PAGES_API_PATH}?menuId=none`).then((result) => {
      if (live && result.ok) setRows(result.body.items);
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <p className="m-0 break-words">
      {rows.length === 0
        ? t('pages.none', { count })
        : t('pages.none-named', { pages: listText(rows.map(names.nameOf), locale) })}
    </p>
  );
}
