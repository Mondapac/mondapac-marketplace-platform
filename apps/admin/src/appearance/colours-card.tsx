'use client';

import { Badge, Button, SettingCheckbox, SettingRow, SettingsSection } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { nextCustomCode, type CustomDraft, type LookDraft } from './look-form.ts';
import {
  PALETTE_ROLES,
  type LookAnswer,
  type PaletteColors,
  type PaletteRow,
} from './look-types.ts';

const P = 'appearance-settings.colours';

/** The palettes in force: the built-in ones from the API and the admin's own from the draft. */
export function palettesOf(saved: LookAnswer, draft: LookDraft): readonly PaletteRow[] {
  return [
    ...saved.palettes.filter((p) => p.builtIn),
    ...draft.custom.map((p) => ({ ...p, builtIn: false, buyerChoosable: false })),
  ];
}

export function Swatches({ colors }: { readonly colors: PaletteColors }) {
  return (
    <span className="inline-flex overflow-hidden rounded-md border border-line" aria-hidden="true">
      {PALETTE_ROLES.map((role) => (
        <span key={role} className="block h-6 w-6" style={{ backgroundColor: colors[role] }} />
      ))}
    </span>
  );
}

/**
 * The Colours card (design v2 §4): the shop palette every new visitor sees, which palettes buyers
 * may choose, and palettes the admin makes. Built-in palettes are locked but can be duplicated; an
 * own palette is edited, archived (buyers who kept it see the shop palette) or, before its first
 * save, removed. Changes are drafts until the tab's Save.
 */
export function ColoursCard({
  saved,
  draft,
  setDraft,
  canManage,
  savedCodes,
  buyerError,
  paletteError,
  onEdit,
}: {
  readonly saved: LookAnswer;
  readonly draft: LookDraft;
  readonly setDraft: (patch: (d: LookDraft) => LookDraft) => void;
  readonly canManage: boolean;
  /** The custom codes the server already holds: those cannot be removed, only archived. */
  readonly savedCodes: ReadonlySet<string>;
  readonly buyerError: boolean;
  readonly paletteError: string | undefined;
  /** Opens the palette drawer (the page renders it outside its form). */
  readonly onEdit: (palette: CustomDraft, isNew: boolean) => void;
}) {
  const t = useTranslations(P);
  const rows = palettesOf(saved, draft);
  const free = nextCustomCode(draft.custom);

  const choose = (code: string, on: boolean) =>
    setDraft((d) => ({
      ...d,
      buyerPalettes: on
        ? d.buyerPalettes.includes(code)
          ? d.buyerPalettes
          : [...d.buyerPalettes, code]
        : d.buyerPalettes.filter((c) => c !== code),
    }));

  const patchCustom = (code: string, patch: Partial<CustomDraft>) =>
    setDraft((d) => ({
      ...d,
      custom: d.custom.map((p) => (p.code === code ? { ...p, ...patch } : p)),
    }));

  function duplicate(source: PaletteRow) {
    if (free === null) return;
    onEdit(
      {
        code: free,
        name: t('copy-of', { name: source.name }).slice(0, 40),
        colors: source.colors,
        archived: false,
      },
      true,
    );
  }

  function archive(row: PaletteRow) {
    patchCustom(row.code, { archived: true });
    choose(row.code, false);
  }

  function remove(code: string) {
    setDraft((d) => ({
      ...d,
      custom: d.custom.filter((p) => p.code !== code),
      buyerPalettes: d.buyerPalettes.filter((c) => c !== code),
    }));
  }

  return (
    <SettingsSection title={t('title')} description={t('intro')}>
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] border-collapse text-start text-sm">
            <caption className="sr-only">{t('table')}</caption>
            <thead>
              <tr className="text-fg-muted">
                <th scope="col" className="py-2 pe-3 text-start font-medium">
                  {t('col.palette')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('col.default')}
                </th>
                <th scope="col" className="px-3 py-2 text-start font-medium">
                  {t('col.buyers')}
                </th>
                <th scope="col" className="py-2 ps-3 text-start font-medium">
                  <span className="sr-only">{t('col.actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isDefault = draft.defaultPalette === row.code;
                const live = !row.archived;
                const own = !row.builtIn;
                return (
                  <tr key={row.code} className="border-t border-line-row align-middle">
                    <th scope="row" className="py-2 pe-3 text-start font-normal">
                      <span className="flex flex-wrap items-center gap-2">
                        <Swatches colors={row.colors} />
                        <span className="font-medium text-fg">{row.name}</span>
                        <Badge tone={row.builtIn ? 'neutral' : row.archived ? 'attention' : 'info'}>
                          {row.builtIn ? t('built-in') : row.archived ? t('archived') : t('custom')}
                        </Badge>
                      </span>
                    </th>
                    <td className="px-3 py-2">
                      <input
                        type="radio"
                        name="default-palette"
                        className="size-5 accent-accent"
                        aria-label={t('default-for', { name: row.name })}
                        checked={isDefault}
                        disabled={!canManage || !live}
                        onChange={() => setDraft((d) => ({ ...d, defaultPalette: row.code }))}
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        className="size-5 accent-accent"
                        aria-label={t('buyers-for', { name: row.name })}
                        checked={live && draft.buyerPalettes.includes(row.code)}
                        disabled={!canManage || !live || !draft.buyerChoice}
                        onChange={(event) => choose(row.code, event.target.checked)}
                      />
                    </td>
                    <td className="py-2 ps-3">
                      {canManage ? (
                        <span className="flex flex-wrap gap-2">
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={free === null}
                            onClick={() => duplicate(row)}
                            aria-label={t('duplicate-for', { name: row.name })}
                          >
                            {t('duplicate')}
                          </Button>
                          {own ? (
                            <>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  onEdit(
                                    draft.custom.find((p) => p.code === row.code)!,
                                    false,
                                  )
                                }
                                aria-label={t('edit-for', { name: row.name })}
                              >
                                {t('edit')}
                              </Button>
                              {row.archived ? (
                                <Button
                                  size="sm"
                                  variant="quiet"
                                  onClick={() => patchCustom(row.code, { archived: false })}
                                  aria-label={t('restore-for', { name: row.name })}
                                >
                                  {t('restore')}
                                </Button>
                              ) : savedCodes.has(row.code) ? (
                                <Button
                                  size="sm"
                                  variant="quiet"
                                  disabled={isDefault}
                                  title={isDefault ? t('archive-default') : undefined}
                                  onClick={() => archive(row)}
                                  aria-label={t('archive-for', { name: row.name })}
                                >
                                  {t('archive')}
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="quiet"
                                  disabled={isDefault}
                                  title={isDefault ? t('archive-default') : undefined}
                                  onClick={() => remove(row.code)}
                                  aria-label={t('remove-for', { name: row.name })}
                                >
                                  {t('remove')}
                                </Button>
                              )}
                            </>
                          ) : null}
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {paletteError === undefined ? null : (
          <p role="alert" className="text-sm text-critical-fg">
            {paletteError}
          </p>
        )}
        {canManage ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="secondary"
              disabled={free === null}
              onClick={() =>
                free === null
                  ? undefined
                  : onEdit({ code: free, name: '', colors: rows[0]!.colors, archived: false }, true)
              }
            >
              {t('new')}
            </Button>
            {free === null ? <span className="text-sm text-fg-muted">{t('max')}</span> : null}
          </div>
        ) : null}
      </div>
      <SettingRow
        id="setting-buyerChoice"
        settingId="buyerChoice"
        label={t('buyer-choice.label')}
        help={t('buyer-choice.help')}
        error={buyerError ? t('buyer-choice.needs-one') : undefined}
        changed={draft.buyerChoice !== saved.buyerChoice}
        disabled={!canManage}
      >
        <SettingCheckbox
          name="buyerChoice"
          text={t(`buyer-choice.${draft.buyerChoice ? 'on' : 'off'}`)}
          checked={draft.buyerChoice}
          onChange={(event) => setDraft((d) => ({ ...d, buyerChoice: event.target.checked }))}
        />
      </SettingRow>
    </SettingsSection>
  );
}
