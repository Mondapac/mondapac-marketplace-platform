import { LoadError, NoAccess, SettingsTitle } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { serverGet } from '../server/server-fetch.ts';
import { requireSession } from '../server/session.ts';
import { SettingsShell } from '../server/settings-shell.tsx';
import { AreaEditor } from './area-editor.tsx';
import {
  AREA_NAMES_PATH,
  AREA_SWITCHES_PATH,
  type AreaForm,
  areaFormPath,
  areaNameIn,
  type AreaNames,
  type AreaRow,
  AREAS_HREF,
  AREAS_MANAGE_PERMISSION,
  type AreaSwitches,
} from './types.ts';

/**
 * The names of the Market's areas by code in the panel's language, for the sellers a Check moves. A failed read
 * shows codes instead: it never blocks the form.
 */
async function areaNamesOf(): Promise<Readonly<Record<string, string>>> {
  const read = await serverGet<AreaNames>(AREA_NAMES_PATH).catch(() => null);
  if (read?.kind !== 'ok') return {};
  const { areas, defaultLanguage }: AreaNames = read.body;
  if (!Array.isArray(areas)) return {};
  const locale = await getLocale();
  const names: Record<string, string> = {};
  for (const area of areas as readonly AreaRow[]) {
    const name = areaNameIn(area.names, defaultLanguage, locale);
    if (typeof name === 'string' && name !== '') names[area.code] = name;
  }
  return names;
}

/**
 * The server part of Add area (no code) and Edit area (one code): the session, the manage key,
 * and the form read. A new area reads its Market's regions and city fleets with the switches.
 */
export async function AreaEditorPage({ code }: { readonly code: string | null }) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = code === null ? t('serviceAreas.editor.title-create') : t('serviceAreas.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="service-areas" title={title} nested>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(AREAS_MANAGE_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('serviceAreas.permission-manage'),
        })}
        backHref={AREAS_HREF}
        backLabel={t('serviceAreas.editor.back')}
      />,
    );
  }
  const failed = () =>
    shell(
      <>
        <div className="mb-4">
          <SettingsTitle>{title}</SettingsTitle>
        </div>
        <LoadError
          message={t('serviceAreas.editor.load-error')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </>,
    );
  if (code === null) {
    // The regions come with the switches read.
    const read = await serverGet<AreaSwitches>(AREA_SWITCHES_PATH);
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind !== 'ok') return failed();
    const blank: AreaForm = {
      code: '',
      name: '',
      region: null,
      postcodes: [],
      version: 0,
      sellerCount: 0,
      regions: read.body.regions ?? [],
      fleets: [],
      fleetOptions: read.body.fleets ?? [],
    };
    return shell(
      <AreaEditor initial={blank} csrfToken={csrfToken} areaNames={await areaNamesOf()} />,
    );
  }
  const read = await serverGet<AreaForm>(areaFormPath(code));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') return failed();
  return shell(
    <AreaEditor
      key={read.body.version}
      initial={read.body}
      csrfToken={csrfToken}
      areaNames={await areaNamesOf()}
    />,
  );
}
