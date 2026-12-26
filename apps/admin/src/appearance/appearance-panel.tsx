'use client';

import {
  Banner,
  Button,
  FileButton,
  SaveBar,
  SettingSwitch,
  SettingInput,
  SettingRow,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  toast,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { listText, partsText } from '../shared/intl.ts';
import { ColoursCard, palettesOf } from './colours-card.tsx';
import { appearanceProblemOf } from './errors.ts';
import {
  failingPalettes,
  lookBodyOf,
  lookChanges,
  lookToDraft,
  type CustomDraft,
  type LookChangeNames,
  type LookDraft,
} from './look-form.ts';
import { LookPreview } from './look-preview.tsx';
import { LogoPreview } from './logo-preview.tsx';
import { FONT_ROLES, LOOK_PATH, lookAnswerOf, type LookAnswer } from './look-types.ts';
import { PaletteDrawer } from './palette-drawer.tsx';
import { FontsCard } from './fonts-card.tsx';
import { ShapeCard } from './shape-card.tsx';
import { pickerLanguageName, StoreHeaderCard } from './store-header-card.tsx';
import { StorefrontTabs } from './storefront-tabs.tsx';
import {
  LOGO_ACCEPT,
  LOGO_IMAGES_PATH,
  LOGO_PATH,
  LOGO_SLOTS,
  LOGO_TYPES,
  logoAnswerOf,
  MAX_ALT,
  MAX_LOGO_UPLOAD_BYTES,
  previewUrl,
  type LogoAnswer,
  type LogoPicture,
  type LogoSlot,
} from './types.ts';

const P = 'appearance-settings';

/** What the admin edits: a picture per slot, the footer switch and the alt text. */
interface Draft {
  readonly main: LogoPicture | null;
  readonly mark: LogoPicture | null;
  readonly footer: LogoPicture | null;
  readonly footerEnabled: boolean;
  readonly altText: string;
}

const toDraft = (answer: LogoAnswer): Draft => ({
  main: answer.main,
  mark: answer.mark,
  footer: answer.footer,
  footerEnabled: answer.footerEnabled,
  altText: answer.altText ?? '',
});

async function reload(): Promise<LogoAnswer | null> {
  const fresh = await callApi<unknown>('GET', LOGO_PATH);
  return fresh.ok ? logoAnswerOf(fresh.body) : null;
}

async function reloadLook(): Promise<LookAnswer | null> {
  const fresh = await callApi<unknown>('GET', LOOK_PATH);
  return fresh.ok ? lookAnswerOf(fresh.body) : null;
}

/** The picture's base64 without the data-URL prefix, or null when the file cannot be read. */
function base64Of(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const comma = text.indexOf(',');
      resolve(comma < 0 ? null : text.slice(comma + 1));
    };
    reader.readAsDataURL(file);
  });
}

const sameId = (a: LogoPicture | null, b: LogoPicture | null) => a?.imageId === b?.imageId;

/**
 * Settings › Storefront › Appearance (16 Dec 2026). The tab is a page of cards: Logo, Colours and
 * Shape (Fonts and the Store header are cards of their own), a live preview of the look, and one save bar for the
 * whole tab. A picture is uploaded when chosen (the server rebuilds it as PNG, WebP and AVIF) and
 * only takes effect on the buyer site when the tab is saved. The logo and the look are two
 * resources with a version each: one save writes the part that changed, logo first, with the
 * version the admin saw; a stale version keeps the draft and compares it with what is saved now.
 */
export function AppearancePanel({
  initial,
  initialLook,
  canManage,
  csrfToken,
}: {
  readonly initial: LogoAnswer;
  readonly initialLook: LookAnswer;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const locale = useLocale();
  const t = useTranslations();
  const removal = useConfirmRemove();
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [uploading, setUploading] = useState<LogoSlot | null>(null);
  const [slotProblem, setSlotProblem] = useState<Readonly<Partial<Record<LogoSlot, string>>>>({});

  const slotName = (slot: LogoSlot) => t(`${P}.slot.${slot}.label`);
  const shownPicture = (picture: LogoPicture | null) =>
    picture === null ? t(`${P}.not-set`) : ltr(`${picture.width}×${picture.height}`, locale);

  const form = useSettingsForm<LogoAnswer, Draft>({
    initial,
    toDraft,
    versionOf: (answer) => answer.version,
    reload,
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      const rows: FieldChange[] = [];
      for (const slot of LOGO_SLOTS) {
        if (!sameId(before[slot], draft[slot])) {
          rows.push({
            key: slot,
            label: slotName(slot),
            saved: shownPicture(before[slot]),
            yours: shownPicture(draft[slot]),
          });
        }
      }
      if (before.footerEnabled !== draft.footerEnabled) {
        rows.push({
          key: 'footerEnabled',
          label: t(`${P}.footer-switch.label`),
          saved: t(`${P}.footer-switch.${before.footerEnabled ? 'on' : 'off'}`),
          yours: t(`${P}.footer-switch.${draft.footerEnabled ? 'on' : 'off'}`),
        });
      }
      if (before.altText.trim() !== draft.altText.trim()) {
        rows.push({
          key: 'altText',
          label: t(`${P}.alt.label`),
          saved: before.altText.trim() === '' ? t(`${P}.not-set`) : before.altText.trim(),
          yours: draft.altText.trim() === '' ? t(`${P}.not-set`) : draft.altText.trim(),
        });
      }
      return rows;
    },
  });

  const lookNames: LookChangeNames = {
    defaultPalette: t(`${P}.colours.changes.default`),
    buyerChoice: t(`${P}.colours.buyer-choice.label`),
    buyerPalettes: t(`${P}.colours.changes.buyers`),
    custom: t(`${P}.colours.changes.own`),
    corners: t(`${P}.shape.corners.label`),
    textSize: t(`${P}.shape.text-size.label`),
    fonts: t(`${P}.fonts.title`),
    languagePicker: t(`${P}.store-header.picker.label`),
    pickerLanguages: t(`${P}.store-header.languages.label`),
  };
  const lookForm = useSettingsForm<LookAnswer, LookDraft>({
    initial: initialLook,
    toDraft: lookToDraft,
    versionOf: (answer) => answer.version,
    reload: reloadLook,
    changes: (saved, draft) => {
      const nameOf = (code: string, d: LookDraft) =>
        palettesOf(initialLook, d).find((p) => p.code === code)?.name ?? code;
      return lookChanges(lookToDraft(saved), draft, lookNames, (field, d) => {
        if (field === 'defaultPalette') return nameOf(d.defaultPalette, d);
        if (field === 'buyerChoice')
          return t(`${P}.colours.buyer-choice.${d.buyerChoice ? 'on' : 'off'}`);
        if (field === 'buyerPalettes')
          return (
            listText(
              d.buyerPalettes.map((code) => nameOf(code, d)),
              locale,
            ) || t(`${P}.not-set`)
          );
        if (field === 'custom')
          return (
            listText(
              d.custom.map((p) =>
                p.archived ? `${p.name} (${t(`${P}.colours.archived`)})` : p.name,
              ),
              locale,
            ) || t(`${P}.not-set`)
          );
        if (field === 'corners') return t(`${P}.shape.corners.${d.corners}`);
        if (field === 'fonts')
          return partsText(
            FONT_ROLES.map((role) => {
              const id = d.fonts[role] ?? 'default';
              return `${t(`${P}.fonts.${role}.label`)}: ${
                t.has(`${P}.fonts.names.${id}`) ? t(`${P}.fonts.names.${id}`) : id
              }`;
            }),
            locale,
            '; ',
          );
        if (field === 'languagePicker')
          return t(`${P}.store-header.picker.${d.languagePicker ? 'on' : 'off'}`);
        if (field === 'pickerLanguages')
          return (
            listText(
              [...d.pickerLanguages].sort().map((code) => pickerLanguageName(code, locale)),
              locale,
            ) || t(`${P}.store-header.languages.only-default`)
          );
        return t(`${P}.shape.text-size.${d.textSize}`);
      });
    },
  });
  const [editing, setEditing] = useState<{ palette: CustomDraft; isNew: boolean } | null>(null);
  const lookDraft = lookForm.draft;
  const setLook = (patch: (d: LookDraft) => LookDraft) => lookForm.setDraft(patch);
  const savedCodes = new Set(lookToDraft(lookForm.saved).custom.map((p) => p.code));
  const buyerNeedsOne = lookDraft.buyerChoice && lookDraft.buyerPalettes.length === 0;
  const weakPalettes = failingPalettes(lookDraft);

  const footerWithoutPicture = form.draft.footerEnabled && form.draft.footer === null;
  const altTooLong = form.draft.altText.trim().length > MAX_ALT;
  const failing: readonly string[] = [
    ...(footerWithoutPicture ? ['footer'] : []),
    ...(altTooLong ? ['altText'] : []),
    ...(buyerNeedsOne ? ['buyerPalettes'] : []),
    ...weakPalettes.map((code) => `palette-${code}`),
  ];
  const live = useLiveErrors<string>(failing);
  const count = canManage ? form.count + lookForm.count : 0;

  const setDraft = (patch: Partial<Draft>) =>
    form.setDraft((current) => ({ ...current, ...patch }));

  function discard() {
    form.discard();
    lookForm.discard();
    live.reset();
    setProblem(null);
    setSlotProblem({});
  }

  async function pick(slot: LogoSlot, files: FileList | null) {
    const file = files?.[0] ?? null;
    if (file === null) return;
    const refuse = (key: string) => setSlotProblem((current) => ({ ...current, [slot]: key }));
    setSlotProblem((current) => ({ ...current, [slot]: undefined }));
    if (!LOGO_TYPES.includes(file.type)) return refuse('file-type');
    if (file.size > MAX_LOGO_UPLOAD_BYTES) return refuse('file-too-large');
    setUploading(slot);
    const image = await base64Of(file);
    if (image === null) {
      setUploading(null);
      return refuse('file-unreadable');
    }
    const answer = await callApi<{ imageId: string; width: number; height: number }>(
      'POST',
      LOGO_IMAGES_PATH,
      { slot, image },
      csrfToken,
    );
    setUploading(null);
    if (answer.ok) {
      const { imageId, width, height } = answer.body;
      setDraft({ [slot]: { imageId, width, height } });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    else refuse(appearanceProblemOf(answer.failure));
  }

  async function save() {
    setProblem(null);
    if (failing.length > 0) {
      live.attempt();
      return;
    }
    let saved = true;
    let sawConflict = false;
    if (form.dirty) {
      const result = await saveLogo();
      if (result.status !== 'saved') saved = false;
      if (result.status === 'conflict') {
        sawConflict = true;
        if (result.reloaded === false) setProblem('conflict');
      }
    }
    if (saved && lookForm.dirty) {
      const result = await saveLook();
      if (result.status !== 'saved') saved = false;
      if (result.status === 'conflict') {
        sawConflict = true;
        if (result.reloaded === false) setProblem('conflict');
      }
    }
    if (saved && !sawConflict) {
      live.reset();
      toast.success(t(`${P}.saved`));
    }
  }

  function saveLogo() {
    return form.run(async (expectedVersion): Promise<SaveResult<LogoAnswer>> => {
      const draft = form.draft;
      const answer = await callApi<unknown>(
        'PUT',
        LOGO_PATH,
        {
          expectedVersion,
          mainImageId: draft.main?.imageId ?? null,
          markImageId: draft.mark?.imageId ?? null,
          footerImageId: draft.footer?.imageId ?? null,
          footerEnabled: draft.footerEnabled,
          altText: draft.altText.trim() === '' ? null : draft.altText.trim(),
        },
        csrfToken,
      );
      if (answer.ok) {
        const next = logoAnswerOf(answer.body);
        if (next !== null) return { status: 'saved', saved: next };
        setProblem('unknown');
        return { status: 'failed' };
      }
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (appearanceProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(appearanceProblemOf(answer.failure));
      return { status: 'failed' };
    });
  }

  function saveLook() {
    return lookForm.run(async (expectedVersion): Promise<SaveResult<LookAnswer>> => {
      const answer = await callApi<unknown>(
        'PUT',
        LOOK_PATH,
        lookBodyOf(lookForm.draft, expectedVersion),
        csrfToken,
      );
      if (answer.ok) {
        const next = lookAnswerOf(answer.body);
        if (next !== null) return { status: 'saved', saved: next };
        setProblem('unknown');
        return { status: 'failed' };
      }
      if (answer.failure.status === 401) window.location.assign('/session-ended');
      else if (appearanceProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
      else setProblem(appearanceProblemOf(answer.failure));
      return { status: 'failed' };
    });
  }

  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    live.shown.length === 0 ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: live.shown.length })}
        items={live.shown.map((code) => {
          if (code === 'footer') {
            return {
              id: 'setting-footer',
              label: slotName('footer'),
              reason: t(`${P}.footer-switch.needs-picture`),
            };
          }
          if (code === 'buyerPalettes') {
            return {
              id: 'setting-buyerChoice',
              label: t(`${P}.colours.buyer-choice.label`),
              reason: t(`${P}.colours.buyer-choice.needs-one`),
            };
          }
          if (code.startsWith('palette-')) {
            const own = lookDraft.custom.find((p) => `palette-${p.code}` === code);
            return {
              id: 'setting-buyerChoice',
              label: own?.name ?? t(`${P}.colours.title`),
              reason: t(`${P}.colours.weak`),
            };
          }
          return {
            id: 'setting-altText',
            label: t(`${P}.alt.label`),
            reason: t(`${P}.alt.too-long`),
          };
        })}
        focusSignal={live.attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    lookForm.theirs === null ? null : (
      <SettingsConflictView
        key="look-conflict"
        conflictId={lookForm.conflictId}
        changes={lookForm.changes}
      />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const savedDraft = toDraft(form.saved);
  const pickerRow = (slot: LogoSlot, enabled: boolean) => {
    const picture = form.draft[slot];
    const busy = uploading === slot;
    const error = slotProblem[slot];
    return (
      <SettingRow
        id={`setting-${slot}`}
        settingId={slot}
        label={slotName(slot)}
        help={t(`${P}.slot.${slot}.help`)}
        error={
          error !== undefined
            ? t(`${P}.error.${error}`)
            : slot === 'footer' && live.has('footer')
              ? t(`${P}.footer-switch.needs-picture`)
              : undefined
        }
        changed={!sameId(form.draft[slot], savedDraft[slot])}
        disabled={!canManage || !enabled}
      >
        <div className="flex flex-wrap items-center gap-3">
          {picture === null ? (
            <span className="text-fg-muted">{t(`${P}.not-set`)}</span>
          ) : (
            <img
              src={previewUrl(slot, picture.imageId)}
              alt=""
              className="max-h-16 max-w-48 rounded-md border border-line bg-surface p-1"
            />
          )}
          {canManage && enabled ? (
            <>
              <FileButton
                accept={LOGO_ACCEPT}
                disabled={busy}
                onFiles={(files) => void pick(slot, files)}
              >
                {busy
                  ? t(`${P}.uploading`)
                  : picture === null
                    ? t(`${P}.choose`)
                    : t(`${P}.replace`)}
              </FileButton>
              {picture === null ? null : (
                <Button
                  variant="secondary"
                  onClick={() =>
                    removal.ask({
                      what: { thing: 'picture' },
                      effect: 'save',
                      onConfirm: () => setDraft({ [slot]: null }),
                    })
                  }
                >
                  {t(`${P}.remove`)}
                </Button>
              )}
            </>
          ) : null}
        </div>
      </SettingRow>
    );
  };

  return (
    <>
      {removal.dialog}
      <SettingsPage
        title={t(`${P}.title`)}
        banner={
          <div className="flex flex-col gap-3">
            <StorefrontTabs active="appearance" />
            {banners}
          </div>
        }
        onSubmit={canManage ? () => void save() : undefined}
        dirty={canManage && form.dirty}
        dirtyCount={count}
        leave={chrome.leave}
        saveBar={
          canManage ? (
            <SaveBar
              {...chrome.saveBar({
                count,
                errorCount: live.shown.length,
                saving: form.saving || lookForm.saving || uploading !== null,
                onDiscard: discard,
              })}
            />
          ) : null
        }
      >
        <SettingsSection title={t(`${P}.logo.title`)} description={t(`${P}.logo.intro`)}>
          {pickerRow('main', true)}
          {pickerRow('mark', true)}
          <SettingRow
            settingId="footerEnabled"
            label={t(`${P}.footer-switch.label`)}
            help={t(`${P}.footer-switch.help`)}
            changed={form.draft.footerEnabled !== savedDraft.footerEnabled}
            disabled={!canManage}
          >
            <SettingSwitch
              name="footerEnabled"
              onText={t(`${P}.footer-switch.on`)}
              offText={t(`${P}.footer-switch.off`)}
              checked={form.draft.footerEnabled}
              onCheckedChange={(checked) => setDraft({ footerEnabled: checked })}
            />
          </SettingRow>
          {pickerRow('footer', form.draft.footerEnabled)}
          <SettingRow
            id="setting-altText"
            settingId="altText"
            label={t(`${P}.alt.label`)}
            help={t(`${P}.alt.help`, { max: MAX_ALT })}
            error={live.has('altText') ? t(`${P}.alt.too-long`) : undefined}
            changed={form.draft.altText.trim() !== savedDraft.altText.trim()}
            disabled={!canManage}
          >
            <SettingInput
              name="altText"
              autoComplete="off"
              maxLength={MAX_ALT + 40}
              placeholder={t(`${P}.alt.placeholder`)}
              value={form.draft.altText}
              onChange={(event) => setDraft({ altText: event.target.value })}
              onBlur={() => live.touch('altText')}
            />
          </SettingRow>
        </SettingsSection>
        <ColoursCard
          saved={lookForm.saved}
          draft={lookDraft}
          setDraft={setLook}
          canManage={canManage}
          savedCodes={savedCodes}
          onEdit={(palette, isNew) => setEditing({ palette, isNew })}
          buyerError={live.has('buyerPalettes')}
          paletteError={
            weakPalettes.length > 0 && live.shown.length > 0 ? t(`${P}.colours.weak`) : undefined
          }
        />
        <FontsCard
          saved={lookForm.saved}
          draft={lookDraft}
          setDraft={setLook}
          canManage={canManage}
        />
        <ShapeCard
          saved={lookForm.saved}
          draft={lookDraft}
          setDraft={setLook}
          canManage={canManage}
        />
        <StoreHeaderCard
          saved={lookForm.saved}
          draft={lookDraft}
          setDraft={setLook}
          canManage={canManage}
        />
        <LookPreview saved={lookForm.saved} draft={lookDraft} />
        <SettingsSection title={t(`${P}.preview.title`)} description={t(`${P}.preview.intro`)}>
          <LogoPreview
            main={form.draft.main}
            mark={form.draft.mark}
            footer={form.draft.footerEnabled ? form.draft.footer : null}
            mainLabel={t(`${P}.preview.header`)}
            phoneLabel={t(`${P}.preview.phone`)}
            footerLabel={t(`${P}.preview.footer`)}
            emptyLabel={t(`${P}.preview.built-in`)}
          />
        </SettingsSection>
      </SettingsPage>
      <PaletteDrawer
        open={editing !== null}
        initial={editing?.palette ?? null}
        isNew={editing?.isNew ?? true}
        onClose={() => setEditing(null)}
        onApply={(palette) => {
          setLook((d) => ({
            ...d,
            custom: d.custom.some((c) => c.code === palette.code)
              ? d.custom.map((c) => (c.code === palette.code ? palette : c))
              : [...d.custom, palette],
          }));
          setEditing(null);
        }}
      />
    </>
  );
}
