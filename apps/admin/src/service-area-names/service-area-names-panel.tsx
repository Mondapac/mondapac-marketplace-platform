'use client';

import { Badge, Banner, Button, Menu, SettingsPage, SettingsSection, Switch } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { languageName, partsText } from '../shared/intl.ts';
import { ArchiveDialog } from './archive-dialog.tsx';
import { EditNamesDialog } from './edit-names-dialog.tsx';
import { HistoryDialog } from './history-dialog.tsx';
import { SwitchDialog, type AskedSwitch } from './switch-dialog.tsx';
import { callApi } from '../api/client.ts';
import type { AreaFreeDelivery } from './area-free-delivery.ts';
import { FreeDeliveryCell } from './free-delivery-cell.tsx';
import {
  AREA_SWITCHES_PATH,
  areaNameIn,
  type AreaNames,
  type AreaRow,
  AREAS_PATH,
  type AreaSwitched,
  type AreaSwitches,
  type WaitingOutside,
  type AreaSwitchName,
  type AreaSwitchRow,
  editAreaHref,
  entryLabel,
  NEW_AREA_HREF,
  ROW_ACTIONS,
} from './types.ts';

/** How many postcode entries a row shows before "and N more". */
const SHOWN_ENTRIES = 4;

/**
 * Settings › Service areas: every area with its names, postcodes, sellers and its two switches
 * (ADR-0060 phase 2). An admin who may edit names changes them; one who holds the manage key
 * switches seller sign-up and delivery, each after a confirm dialog and a two-step code. The
 * History button shows the newest changes. With the manage key the admin also adds an area, opens
 * one area's Edit area page and archives an area (phase 3). Without the switches (their read failed) the names
 * still show, with a notice.
 */
export function ServiceAreaNamesPanel({
  initial,
  switches: initialSwitches,
  freeDelivery = null,
  freeDeliveryFailed = false,
  csrfToken,
}: {
  readonly initial: AreaNames;
  /** Null when the switches could not be read. */
  readonly switches: AreaSwitches | null;
  /** The free-delivery amounts; null for an admin who may not manage them, or when not read. */
  readonly freeDelivery?: AreaFreeDelivery | null;
  /** The amounts could not be read: the column is away, and the page says why. */
  readonly freeDeliveryFailed?: boolean;
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  const t = useTranslations('serviceAreas');
  const [areas, setAreas] = useState(initial.areas);
  const [switches, setSwitches] = useState(initialSwitches);
  const [editing, setEditing] = useState<string | null>(null);
  const [asked, setAsked] = useState<AskedSwitch | null>(null);
  const [history, setHistory] = useState(false);
  const [archiving, setArchiving] = useState<string | null>(null);
  const router = useRouter();
  const editingArea = areas.find((area) => area.code === editing) ?? null;
  // A names save answers the names row only: the switches keep what the switches read said.
  const replace = (next: AreaRow) =>
    setAreas((all) => all.map((area) => (area.code === next.code ? next : area)));
  const switchOf = (code: string) => switches?.areas.find((row) => row.code === code) ?? null;
  const switched = (next: AreaSwitched) =>
    setSwitches((all) =>
      all === null
        ? all
        : {
            ...all,
            areas: all.areas.map((row) =>
              row.code === next.code
                ? {
                    ...row,
                    sellerOnboardingEnabled: next.sellerOnboardingEnabled,
                    deliveryEnabled: next.deliveryEnabled,
                    version: next.version,
                  }
                : row,
            ),
          },
    );
  // After a stale or missing area: read the switches again; a failed read keeps what is shown.
  const reloadSwitches = async () => {
    const result = await callApi<AreaSwitches>('GET', AREA_SWITCHES_PATH);
    if (!result.ok) return;
    setSwitches(result.body);
    // An open dialog sends the version just read, so a second try is not stale again.
    setAsked((open) => {
      if (open === null) return open;
      const fresh = result.body.areas.find((row) => row.code === open.area.code);
      return fresh === undefined ? null : { ...open, area: fresh };
    });
  };
  const canManage = switches?.canManage === true;
  const nameOfArea = (area: AreaRow) =>
    areaNameIn(area.names, initial.defaultLanguage, locale) ?? area.code;
  // After a refused save the row (or the caller's rights) may have changed: read the list again.
  // A failed read keeps what is shown.
  const reload = async () => {
    const result = await callApi<AreaNames>('GET', AREAS_PATH);
    if (result.ok) setAreas(result.body.areas);
  };
  const known = (area: AreaRow) => ROW_ACTIONS.some((id) => area.actions.includes(id));
  // The manage key adds Edit area and Archive to every row the switches read returned.
  const managed = (area: AreaRow) => canManage && switchOf(area.code) !== null;
  const hasActions = areas.some((area) => known(area) || managed(area));
  const archivingRow = archiving === null ? null : switchOf(archiving);
  const archivingArea = areas.find((area) => area.code === archiving) ?? null;
  const archived = (code: string) => {
    setAreas((all) => all.filter((area) => area.code !== code));
    setSwitches((all) =>
      all === null ? all : { ...all, areas: all.areas.filter((row) => row.code !== code) },
    );
  };
  // With no rows nothing says what the caller may do, so the neutral intro is shown.
  const readOnly = areas.length > 0 && !areas.some(known) && !canManage;

  const ask = (area: AreaRow, row: AreaSwitchRow, which: AreaSwitchName, on: boolean) =>
    setAsked({ area: row, name: nameOfArea(area), which, on });

  const switchCell = (area: AreaRow, row: AreaSwitchRow | null, which: AreaSwitchName) => {
    if (row === null) return <span className="text-fg-muted">-</span>;
    const on = which === 'delivery' ? row.deliveryEnabled : row.sellerOnboardingEnabled;
    const label = t(`switch.label.${which === 'delivery' ? 'delivery' : 'sign-up'}`, {
      name: nameOfArea(area),
    });
    return (
      <span className="inline-flex items-center gap-2">
        <Switch
          checked={on}
          aria-label={label}
          disabled={!canManage}
          onCheckedChange={(next) => ask(area, row, which, next)}
        />
        <span className="text-fg-secondary">{on ? t('switch.on') : t('switch.off')}</span>
      </span>
    );
  };

  const description = [
    readOnly ? t('read-only') : t('intro'),
    switches !== null && !canManage && areas.length > 0 ? t('switch.read-only') : null,
    freeDelivery !== null && areas.length > 0 && !freeDelivery.active
      ? t('free-delivery.inactive')
      : null,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <Button variant="secondary" onClick={() => setHistory(true)}>
            {t('history.open')}
          </Button>
          {canManage ? (
            <Button variant="primary" onClick={() => router.push(NEW_AREA_HREF)}>
              {t('add')}
            </Button>
          ) : null}
        </>
      }
    >
      <SettingsSection title={t('section')} description={description}>
        <div className="flex flex-col gap-4 p-5">
          {switches === null ? <Banner tone="attention">{t('switch.unavailable')}</Banner> : null}
          {freeDeliveryFailed ? (
            <Banner tone="attention">{t('free-delivery.unavailable')}</Banner>
          ) : null}
          {areas.length === 0 ? (
            <p className="rounded-lg border border-line p-4 text-sm text-fg-muted">{t('empty')}</p>
          ) : (
            <div className="relative overflow-x-auto rounded-lg border border-line">
              <table className="w-full text-start text-sm max-sm:block sm:min-w-200">
                <caption className="sr-only">{t('title')}</caption>
                <thead className="bg-muted text-fg-muted max-sm:hidden">
                  <tr>
                    <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                      {t('col.area')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('col.names')}
                    </th>
                    <th scope="col" className="px-3 py-3 font-medium">
                      {t('col.postcodes')}
                    </th>
                    <th
                      scope="col"
                      className="whitespace-nowrap px-3 py-3 text-end rtl:text-start font-medium"
                    >
                      {t('col.sellers')}
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                      {t('col.sign-up')}
                    </th>
                    <th scope="col" className="whitespace-nowrap px-3 py-3 font-medium">
                      {t('col.delivery')}
                    </th>
                    {freeDelivery === null ? null : (
                      <th
                        scope="col"
                        className="whitespace-nowrap px-3 py-3 text-end rtl:text-start font-medium"
                      >
                        {t('col.free-delivery')}
                      </th>
                    )}
                    {hasActions ? (
                      <th scope="col" className="px-3 py-3 font-medium">
                        <span className="sr-only">{t('col.actions')}</span>
                      </th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-row max-sm:block">
                  {areas.map((area) => {
                    const label = nameOfArea(area);
                    const sw = switchOf(area.code);
                    return (
                      <tr key={area.code} className="max-sm:relative max-sm:block max-sm:p-4">
                        <td className="px-3 py-3 align-top max-sm:block max-sm:p-0 max-sm:pe-12">
                          <div className="font-medium text-fg">{label}</div>
                          <div className="text-fg-muted">
                            {partsText(
                              area.region === null ? [area.code] : [area.code, area.region],
                              locale,
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 align-top max-sm:mt-2 max-sm:block max-sm:p-0">
                          <ul className="flex flex-col gap-1">
                            {initial.languages.map((tag) => {
                              const entry = area.names[tag];
                              if (entry === undefined) return null;
                              return (
                                <li key={tag} className="flex flex-wrap items-center gap-2">
                                  <span className="text-fg-muted">
                                    {languageName(tag, locale)}:
                                  </span>
                                  <span dir="auto">{entry.name}</span>
                                  {entry.edited ? (
                                    <Badge tone="attention">{t('edited')}</Badge>
                                  ) : null}
                                </li>
                              );
                            })}
                          </ul>
                        </td>
                        <td className="px-3 py-3 align-top max-sm:mt-3 max-sm:block max-sm:p-0">
                          <span className="text-fg-muted sm:sr-only">{t('col.postcodes')}: </span>
                          {sw === null ? (
                            <span className="text-fg-muted">-</span>
                          ) : (
                            <>
                              <span dir="ltr">
                                {partsText(
                                  sw.postcodes.slice(0, SHOWN_ENTRIES).map(entryLabel),
                                  locale,
                                  ', ',
                                )}
                              </span>
                              {sw.postcodes.length > SHOWN_ENTRIES
                                ? ` ${t('postcodes-more', { count: sw.postcodes.length - SHOWN_ENTRIES })}`
                                : ''}
                              <div className="text-fg-muted">
                                {t('postcode-count', { count: sw.postcodeCount })}
                              </div>
                            </>
                          )}
                        </td>
                        <td className="px-3 py-3 align-top tabular-nums max-sm:mt-2 max-sm:block max-sm:p-0 sm:text-end sm:rtl:text-start">
                          <span className="text-fg-muted sm:sr-only">{t('col.sellers')}: </span>
                          {sw === null ? '-' : sw.sellerCount}
                          {(sw?.waitingCount ?? 0) > 0 ? (
                            <div className="whitespace-nowrap text-fg-muted">
                              {t('waiting.in-area', { count: sw!.waitingCount! })}
                            </div>
                          ) : null}
                        </td>
                        <td className="px-3 py-3 align-top max-sm:mt-3 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:p-0">
                          <span className="text-fg-muted sm:hidden">{t('col.sign-up')}</span>
                          {switchCell(area, sw, 'sellerOnboarding')}
                        </td>
                        <td className="px-3 py-3 align-top max-sm:mt-3 max-sm:flex max-sm:items-center max-sm:justify-between max-sm:p-0">
                          <span className="text-fg-muted sm:hidden">{t('col.delivery')}</span>
                          {switchCell(area, sw, 'delivery')}
                        </td>
                        {freeDelivery === null ? null : (
                          <td className="px-3 py-3 align-top tabular-nums max-sm:mt-3 max-sm:flex max-sm:items-start max-sm:justify-between max-sm:p-0 sm:text-end sm:rtl:text-start">
                            <span className="text-fg-muted sm:hidden">
                              {t('col.free-delivery')}
                            </span>
                            <FreeDeliveryCell saved={freeDelivery} code={area.code} name={label} />
                          </td>
                        )}
                        {hasActions ? (
                          <td className="px-3 py-3 align-top max-sm:absolute max-sm:end-2 max-sm:top-2 max-sm:p-0">
                            {known(area) || managed(area) ? (
                              <Menu
                                label={t('actions-for', { name: label })}
                                items={[
                                  ...(managed(area)
                                    ? [
                                        {
                                          id: 'edit-area',
                                          label: t('edit-area'),
                                          onSelect: () => router.push(editAreaHref(area.code)),
                                        },
                                      ]
                                    : []),
                                  ...(known(area)
                                    ? [
                                        {
                                          id: 'edit-names',
                                          label: t('edit'),
                                          onSelect: () => setEditing(area.code),
                                        },
                                      ]
                                    : []),
                                  ...(managed(area)
                                    ? [
                                        {
                                          id: 'archive',
                                          label: t('archive.open'),
                                          tone: 'critical' as const,
                                          onSelect: () => setArchiving(area.code),
                                        },
                                      ]
                                    : []),
                                ]}
                              />
                            ) : null}
                          </td>
                        ) : null}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {switches === null || (switches.waitingOutside?.count ?? 0) === 0 ? null : (
            <WaitingOutsideAreas waiting={switches.waitingOutside!} />
          )}
        </div>
      </SettingsSection>
      {editingArea === null ? null : (
        <EditNamesDialog
          key={editingArea.code}
          area={editingArea}
          config={initial}
          csrfToken={csrfToken}
          onClose={() => setEditing(null)}
          onSaved={replace}
          onRefused={() => void reload()}
        />
      )}
      {asked === null ? null : (
        <SwitchDialog
          key={`${asked.area.code}:${asked.which}`}
          asked={asked}
          csrfToken={csrfToken}
          onClose={() => setAsked(null)}
          onSwitched={switched}
          onStale={() => void reloadSwitches()}
        />
      )}
      {archivingRow === null || archivingArea === null ? null : (
        <ArchiveDialog
          key={archivingRow.code}
          area={archivingRow}
          name={nameOfArea(archivingArea)}
          areaNames={Object.fromEntries(areas.map((area) => [area.code, nameOfArea(area)]))}
          csrfToken={csrfToken}
          onClose={() => setArchiving(null)}
          onArchived={archived}
          onStale={() => void reloadSwitches()}
        />
      )}
      {history ? (
        <HistoryDialog
          areas={areas.map((area) => ({ code: area.code, name: nameOfArea(area) }))}
          onClose={() => setHistory(false)}
        />
      ) : null}
    </SettingsPage>
  );
}

/** People on the seller waiting list in postcodes that no area has: numbers, never who. */
function WaitingOutsideAreas({ waiting }: { readonly waiting: WaitingOutside }) {
  const t = useTranslations('serviceAreas.waiting');
  const locale = useLocale();
  const shown = waiting.postcodes.map(({ postcode, count }) => t('postcode', { postcode, count }));
  return (
    <section className="text-sm">
      <h3 className="font-medium text-fg">{t('outside-title')}</h3>
      <p className="text-fg-muted">{t('outside', { count: waiting.count })}</p>
      <p className="text-fg-muted">{t('postcodes', { list: partsText(shown, locale, ', ') })}</p>
    </section>
  );
}
