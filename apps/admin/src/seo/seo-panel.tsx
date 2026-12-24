'use client';

import {
  Banner,
  Button,
  FileButton,
  SaveBar,
  SettingInput,
  SettingRow,
  SettingSelect,
  SettingsErrorSummary,
  SettingsPage,
  SettingsSection,
  SettingTextArea,
  toast,
  useLiveErrors,
  useSettingsForm,
  type FieldChange,
  type SaveResult,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { useConfirmRemove } from '../shared/confirm-remove.tsx';
import { callApi } from '../api/client.ts';
import { SettingsConflictView } from '../settings/conflict-view.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import { useChangeHistory } from '../settings/last-changed.tsx';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { seoProblemOf } from './errors.ts';
import { useHistory } from './history-card.tsx';
import { usePageTypes } from './page-types-card.tsx';
import { GooglePreview, SharePreview } from './previews.tsx';
import {
  BusinessCard,
  IndexingCard,
  MANAGE_TEXT_KEYS,
  ToolsCard,
  manageBody,
  manageDraftOf,
  manageProblems,
  normalised,
  sameManage,
  type ManageDraft,
} from './protected-cards.tsx';
import {
  BOUNDS,
  badPlaceholder,
  fillTemplate,
  hasForbiddenText,
  ICON_ACCEPT,
  ICON_TYPES,
  iconIdOf,
  MAX_ICON_BYTES,
  MAX_SHARE_BYTES,
  PAGE_TYPES,
  previewUrl,
  SELLER_PAGES,
  SEO_ICON_PATH,
  SEO_PATH,
  SEO_PROTECTED_PATH,
  SEO_SHARE_IMAGE_PATH,
  textLength,
  SHARE_ACCEPT,
  SHARE_TYPES,
  seoAnswerOf,
  type PageTemplate,
  type PageType,
  type SellerPages,
  type SeoAnswer,
  type SeoPageData,
} from './types.ts';
import { base64Of } from './upload.ts';

const P = 'seo-settings';

/** What the admin edits in this tab; `manage` is the protected part (phase 3). */
interface Draft {
  readonly manage: ManageDraft;
  readonly siteName: string;
  readonly titleTemplate: string;
  readonly defaultDescription: string;
  readonly shareImageId: string | null;
  readonly shareAlt: string;
  readonly sellerPages: SellerPages;
  readonly pageTemplates: Readonly<Record<PageType, PageTemplate>>;
  readonly iconId: string | null;
}

const toDraft = (data: SeoPageData): Draft => {
  const s = data.seo.settings;
  return {
    manage: manageDraftOf(s.manage),
    siteName: s.siteName,
    titleTemplate: s.titleTemplate,
    defaultDescription: s.defaultDescription,
    shareImageId: s.defaultShareImage?.ref ?? null,
    shareAlt: s.defaultShareImage?.alt ?? '',
    sellerPages: s.sellerPages,
    pageTemplates: s.pageTemplates,
    iconId: data.iconId,
  };
};

async function reload(): Promise<SeoPageData | null> {
  const [seo, icon] = await Promise.all([
    callApi<unknown>('GET', SEO_PATH),
    callApi<unknown>('GET', SEO_ICON_PATH),
  ]);
  if (!seo.ok || !icon.ok) return null;
  const answer = seoAnswerOf(seo.body);
  const iconId = iconIdOf(icon.body);
  return answer === null || iconId === undefined ? null : { seo: answer, iconId };
}

const sameTemplate = (a: PageTemplate, b: PageTemplate) =>
  a.title === b.title && a.description === b.description;

type UploadKind = 'share' | 'icon';

/**
 * Settings › Storefront › SEO (phases 1 and 3, 17 Dec 2026). A page of cards with ONE save bar for
 * the whole tab: Status with the indexing switch, Search appearance with its two previews, Site
 * icon, Page types, Business details, Verification & analytics and History. A save writes the
 * texts, the share picture and the templates (`PUT seo`, edit permission), then the protected
 * fields (`PUT seo/protected`, manage permission and the admin's two-step code, asked only when a
 * protected field changed), then the chosen site icon. Pictures are uploaded when chosen but only
 * take effect when saved.
 */
export function SeoPanel({
  initial,
  canEdit,
  canManage = false,
  csrfToken,
}: {
  readonly initial: SeoPageData;
  readonly canEdit: boolean;
  /** `storefront.seo.manage`: the protected cards can be changed. */
  readonly canManage?: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations();
  const removal = useConfirmRemove();
  const guarded = useGuardedCall();
  // The page saves when either part can be changed; each card follows its own permission.
  const canSave = canEdit || canManage;
  // Whether the last save left the protected part unsaved (set inside the save run).
  const manageLeftRef = useRef(false);
  const chrome = useSettingsChrome();
  const [problem, setProblem] = useState<string | null>(null);
  const [uploading, setUploading] = useState<UploadKind | null>(null);
  const [uploadProblem, setUploadProblem] = useState<Readonly<Partial<Record<UploadKind, string>>>>(
    {},
  );

  const shown = (value: string | null) =>
    value === null || value === '' ? t(`${P}.not-set`) : value;
  const templateText = (template: PageTemplate) =>
    `${template.title ?? t(`${P}.page-types.default`)} / ${template.description ?? t(`${P}.page-types.default`)}`;

  const form = useSettingsForm<SeoPageData, Draft>({
    initial,
    toDraft,
    versionOf: (data) => data.seo.version,
    reload,
    changes: (saved, draft): readonly FieldChange[] => {
      const before = toDraft(saved);
      const rows: FieldChange[] = [];
      if (before.manage.indexing !== draft.manage.indexing) {
        rows.push({
          key: 'indexing',
          label: t(`${P}.field.indexing`),
          saved: t(`${P}.status.${before.manage.indexing}`),
          yours: t(`${P}.status.${draft.manage.indexing}`),
        });
      }
      for (const key of MANAGE_TEXT_KEYS) {
        if (normalised(key, before.manage[key]) !== normalised(key, draft.manage[key])) {
          rows.push({
            key,
            label: t(`${P}.field.${key}`),
            saved: shown(normalised(key, before.manage[key])),
            yours: shown(normalised(key, draft.manage[key])),
          });
        }
      }
      const text = (key: 'siteName' | 'titleTemplate' | 'defaultDescription' | 'shareAlt') => {
        if (before[key].trim() !== draft[key].trim()) {
          rows.push({
            key,
            label: t(`${P}.field.${key}`),
            saved: shown(before[key].trim()),
            yours: shown(draft[key].trim()),
          });
        }
      };
      text('siteName');
      text('titleTemplate');
      text('defaultDescription');
      if (before.shareImageId !== draft.shareImageId) {
        rows.push({
          key: 'shareImage',
          label: t(`${P}.field.shareImage`),
          saved: shown(before.shareImageId === null ? null : t(`${P}.picture-set`)),
          yours: shown(draft.shareImageId === null ? null : t(`${P}.picture-set`)),
        });
      }
      if (draft.shareImageId !== null || before.shareImageId !== null) text('shareAlt');
      if (before.sellerPages !== draft.sellerPages) {
        rows.push({
          key: 'sellerPages',
          label: t(`${P}.field.sellerPages`),
          saved: t(`${P}.seller-pages.${before.sellerPages}`),
          yours: t(`${P}.seller-pages.${draft.sellerPages}`),
        });
      }
      for (const type of PAGE_TYPES) {
        if (!sameTemplate(before.pageTemplates[type], draft.pageTemplates[type])) {
          rows.push({
            key: `template-${type}`,
            label: t(`${P}.page-types.type.${type}`),
            saved: templateText(before.pageTemplates[type]),
            yours: templateText(draft.pageTemplates[type]),
          });
        }
      }
      if (before.iconId !== draft.iconId) {
        rows.push({
          key: 'siteIcon',
          label: t(`${P}.field.siteIcon`),
          saved: shown(before.iconId === null ? null : t(`${P}.picture-set`)),
          yours: shown(draft.iconId === null ? null : t(`${P}.picture-set`)),
        });
      }
      return rows;
    },
  });

  const d = form.draft;
  const nameLength = textLength(d.siteName);
  const nameBad = nameLength === 0 || nameLength > BOUNDS.siteName || hasForbiddenText(d.siteName);
  const templateBad =
    textLength(d.titleTemplate) > BOUNDS.titleTemplate ||
    hasForbiddenText(d.titleTemplate) ||
    !d.titleTemplate.includes('{title}') ||
    badPlaceholder(d.titleTemplate, ['title', 'site']);
  const descriptionLength = textLength(d.defaultDescription);
  const descriptionBad =
    descriptionLength < BOUNDS.descriptionMin ||
    descriptionLength > BOUNDS.descriptionMax ||
    hasForbiddenText(d.defaultDescription);
  const altLength = textLength(d.shareAlt);
  const altBad =
    d.shareImageId !== null &&
    (altLength === 0 || altLength > BOUNDS.alt || hasForbiddenText(d.shareAlt));
  const failing: readonly string[] = [
    ...manageProblems(d.manage),
    ...(nameBad ? ['siteName'] : []),
    ...(templateBad ? ['titleTemplate'] : []),
    ...(descriptionBad ? ['defaultDescription'] : []),
    ...(altBad ? ['shareAlt'] : []),
  ];
  const live = useLiveErrors<string>(failing);
  const count = canSave ? form.count : 0;
  const savedDraft = toDraft(form.saved);

  const setDraft = (patch: Partial<Draft>) =>
    form.setDraft((current) => ({ ...current, ...patch }));
  const setManage = (patch: Partial<ManageDraft>) =>
    form.setDraft((current) => ({ ...current, manage: { ...current.manage, ...patch } }));

  function discard() {
    form.discard();
    live.reset();
    setProblem(null);
    setUploadProblem({});
  }

  async function pick(kind: UploadKind, files: FileList | null) {
    const file = files?.[0] ?? null;
    if (file === null) return;
    const refuse = (key: string) => setUploadProblem((current) => ({ ...current, [kind]: key }));
    setUploadProblem((current) => ({ ...current, [kind]: undefined }));
    const types = kind === 'share' ? SHARE_TYPES : ICON_TYPES;
    if (!types.includes(file.type)) return refuse('file-type');
    if (file.size > (kind === 'share' ? MAX_SHARE_BYTES : MAX_ICON_BYTES)) {
      return refuse('file-too-large');
    }
    setUploading(kind);
    const image = await base64Of(file);
    if (image === null) {
      setUploading(null);
      return refuse('file-unreadable');
    }
    const answer = await callApi<{ imageId: string }>(
      'POST',
      kind === 'share' ? SEO_SHARE_IMAGE_PATH : SEO_ICON_PATH,
      { image },
      csrfToken,
    );
    setUploading(null);
    if (answer.ok) {
      if (kind === 'share') setDraft({ shareImageId: answer.body.imageId });
      else setDraft({ iconId: answer.body.imageId });
      return;
    }
    if (answer.failure.status === 401) window.location.assign('/session-ended');
    else refuse(seoProblemOf(answer.failure));
  }

  async function save() {
    setProblem(null);
    if (failing.length > 0) {
      live.attempt();
      return;
    }
    const draft = form.draft;
    const result = await form.run(async (expectedVersion): Promise<SaveResult<SeoPageData>> => {
      const before = form.saved;
      let seo: SeoAnswer = before.seo;
      const texts = toDraft(before);
      const textsChanged =
        texts.siteName.trim() !== draft.siteName.trim() ||
        texts.titleTemplate.trim() !== draft.titleTemplate.trim() ||
        texts.defaultDescription.trim() !== draft.defaultDescription.trim() ||
        texts.shareImageId !== draft.shareImageId ||
        (draft.shareImageId !== null && texts.shareAlt.trim() !== draft.shareAlt.trim()) ||
        texts.sellerPages !== draft.sellerPages ||
        PAGE_TYPES.some(
          (type) => !sameTemplate(texts.pageTemplates[type], draft.pageTemplates[type]),
        );
      if (textsChanged) {
        const answer = await callApi<unknown>(
          'PUT',
          SEO_PATH,
          {
            expectedVersion,
            settings: {
              siteName: draft.siteName.trim(),
              titleTemplate: draft.titleTemplate.trim(),
              defaultDescription: draft.defaultDescription.trim(),
              defaultShareImage:
                draft.shareImageId === null
                  ? null
                  : { ref: draft.shareImageId, alt: draft.shareAlt.trim() },
              sellerPages: draft.sellerPages,
              sameAs: before.seo.settings.sameAs,
              pageTemplates: draft.pageTemplates,
            },
          },
          csrfToken,
        );
        if (!answer.ok) {
          if (answer.failure.status === 401) window.location.assign('/session-ended');
          else if (seoProblemOf(answer.failure) === 'conflict') return { status: 'conflict' };
          else setProblem(seoProblemOf(answer.failure));
          return { status: 'failed' };
        }
        const next = seoAnswerOf(answer.body);
        if (next === null) {
          setProblem('unknown');
          return { status: 'failed' };
        }
        seo = next;
      }
      let manageFailed = false;
      if (!sameManage(texts.manage, draft.manage)) {
        // The code dialog opens here when the API asks for it; the request is then repeated once.
        const answer = await guarded<unknown>(
          'PUT',
          SEO_PROTECTED_PATH,
          {
            expectedVersion: seo.version,
            settings: manageBody(draft.manage, before.seo.settings.manage),
          },
          csrfToken,
        );
        const next = answer.ok ? seoAnswerOf(answer.body) : null;
        if (next !== null) {
          seo = next;
        } else if (!answer.ok && answer.failure.status === 401) {
          window.location.assign('/session-ended');
          return { status: 'failed' };
        } else if (seo === before.seo) {
          // Nothing was saved yet: the whole save stops here.
          if (!answer.ok && isStepUpCancelled(answer)) return { status: 'failed' };
          if (!answer.ok && seoProblemOf(answer.failure) === 'conflict')
            return { status: 'conflict' };
          setProblem(answer.ok ? 'unknown' : seoProblemOf(answer.failure));
          return { status: 'failed' };
        } else {
          // The texts are saved; the protected part is not (refused, conflict or a closed code
          // dialog). It stays in the draft for Save, and the admin is told which part is missing.
          manageFailed = true;
          const code = answer.ok ? 'unknown' : seoProblemOf(answer.failure);
          setProblem(code === 'conflict' ? 'protected-conflict' : 'protected-failed');
        }
      }
      let iconId = before.iconId;
      if (before.iconId !== draft.iconId) {
        const answer = await callApi<unknown>(
          'PUT',
          SEO_ICON_PATH,
          { imageId: draft.iconId },
          csrfToken,
        );
        if (answer.ok) {
          iconId = draft.iconId;
        } else if (answer.failure.status === 401) {
          window.location.assign('/session-ended');
        } else {
          // The texts are saved; the icon is not. Keep the icon in the draft so Save tries again.
          setProblem('icon-failed');
        }
      }
      manageLeftRef.current = manageFailed;
      return { status: 'saved', saved: { seo, iconId } };
    });
    if (result.status === 'saved') {
      const manageLeft = manageLeftRef.current;
      if (result.saved.iconId !== draft.iconId || manageLeft) {
        // A part did not save: keep it in the draft so Save tries it again.
        form.setDraft((current) => ({
          ...current,
          iconId: draft.iconId,
          manage: manageLeft ? draft.manage : current.manage,
        }));
      } else {
        live.reset();
        toast.success(t(`${P}.saved`));
      }
    } else if (result.status === 'conflict' && result.reloaded === false) setProblem('conflict');
  }

  const pageTypes = usePageTypes({
    templates: d.pageTemplates,
    saved: savedDraft.pageTemplates,
    canEdit,
    onChange: (type, template) =>
      form.setDraft((current) => ({
        ...current,
        pageTemplates: { ...current.pageTemplates, [type]: template },
      })),
  });
  const history = useHistory({
    version: form.saved.seo.version,
    canEdit,
    dirty: form.dirty,
    csrfToken,
    onRestored: (restored) => {
      form.adopt({ seo: restored, iconId: form.saved.iconId });
      toast.success(t(`${P}.history.restored`));
    },
  });
  const changeHistory = useChangeHistory(
    form.saved.seo.lastChanged,
    'storefront/admin/seo/history',
  );
  const sample = {
    title: t(`${P}.sample.title`),
    site: d.siteName.trim() === '' ? t(`${P}.sample.site`) : d.siteName.trim(),
  };
  const sampleTitle = fillTemplate(d.titleTemplate, sample);
  const settings = form.saved.seo;

  const manageProps = {
    draft: d.manage,
    saved: savedDraft.manage,
    answer: settings,
    canManage,
    live,
    onChange: setManage,
  };
  const errorLabel = (code: string) => t(`${P}.field.${code}`);
  const errorReason = (code: string) => t(`${P}.invalid.${code}`);

  const banners = [
    canSave ? null : (
      <Banner key="read-only" tone="info">
        {t(`${P}.read-only`)}
      </Banner>
    ),
    canSave && !canEdit ? (
      <Banner key="manage-only" tone="info">
        {t(`${P}.read-only-edit`)}
      </Banner>
    ) : null,
    live.shown.length === 0 ? null : (
      <SettingsErrorSummary
        key="invalid"
        title={t('settings.errors.title', { count: live.shown.length })}
        items={live.shown.map((code) => ({
          id: `setting-${code}`,
          label: errorLabel(code),
          reason: errorReason(code),
        }))}
        focusSignal={live.attempts}
      />
    ),
    form.theirs === null ? null : (
      <SettingsConflictView key="conflict" conflictId={form.conflictId} changes={form.changes} />
    ),
    problem === null ? null : (
      <Banner key="problem" tone="critical">
        {t(`${P}.error.${problem}`)}
      </Banner>
    ),
  ].filter((node) => node !== null);

  const pictureRow = (
    kind: UploadKind,
    id: string | null,
    label: string,
    help: string | undefined,
  ) => {
    const busy = uploading === kind;
    const error = uploadProblem[kind];
    return (
      <SettingRow
        id={`setting-${kind}`}
        settingId={kind === 'share' ? 'shareImage' : 'siteIcon'}
        label={label}
        help={help}
        error={error === undefined ? undefined : t(`${P}.error.${error}`)}
        changed={id !== (kind === 'share' ? savedDraft.shareImageId : savedDraft.iconId)}
        disabled={!canEdit}
      >
        <div className="flex flex-wrap items-center gap-3">
          {id === null ? (
            <span className="text-fg-muted">
              {kind === 'icon' ? t(`${P}.icon.leaf`) : t(`${P}.not-set`)}
            </span>
          ) : (
            <img
              src={previewUrl(id, kind === 'share' ? 'share' : 'icon-96')}
              alt=""
              className={
                kind === 'share'
                  ? 'aspect-[1200/630] max-h-20 rounded-md border border-line object-cover'
                  : 'size-16 rounded-md border border-line bg-surface p-1'
              }
            />
          )}
          {canEdit ? (
            <>
              <FileButton
                accept={kind === 'share' ? SHARE_ACCEPT : ICON_ACCEPT}
                disabled={busy}
                onFiles={(files) => void pick(kind, files)}
              >
                {busy ? t(`${P}.uploading`) : id === null ? t(`${P}.choose`) : t(`${P}.replace`)}
              </FileButton>
              {id === null ? null : (
                <Button
                  variant="secondary"
                  aria-label={t(`${P}.remove-kind.${kind}`)}
                  onClick={() =>
                    removal.ask({
                      what: { thing: kind === 'share' ? 'picture' : 'icon' },
                      effect: 'save',
                      onConfirm: () =>
                        kind === 'share'
                          ? setDraft({ shareImageId: null })
                          : setDraft({ iconId: null }),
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
    <SettingsPage
      title={t(`${P}.title`)}
      lastChanged={changeHistory.line ?? { text: t(`${P}.version-defaults`) }}
      overlay={
        <>
          {changeHistory.drawer}
          {removal.dialog}
          {pageTypes.overlay}
          {history.overlay}
        </>
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      onSubmit={canSave ? () => void save() : undefined}
      dirty={canSave && form.dirty}
      dirtyCount={count}
      leave={chrome.leave}
      saveBar={
        canSave ? (
          <SaveBar
            {...chrome.saveBar({
              count,
              errorCount: live.shown.length,
              saving: form.saving || uploading !== null,
              onDiscard: discard,
            })}
          />
        ) : null
      }
    >
      <IndexingCard {...manageProps} />

      <SettingsSection title={t(`${P}.search.title`)} description={t(`${P}.search.intro`)}>
        <SettingRow
          id="setting-siteName"
          settingId="siteName"
          label={t(`${P}.field.siteName`)}
          help={t(`${P}.search.site-name-help`, { max: BOUNDS.siteName })}
          error={live.has('siteName') ? errorReason('siteName') : undefined}
          changed={d.siteName.trim() !== savedDraft.siteName.trim()}
          disabled={!canEdit}
        >
          <SettingInput
            name="siteName"
            autoComplete="off"
            maxLength={BOUNDS.siteName + 40}
            value={d.siteName}
            onChange={(event) => setDraft({ siteName: event.target.value })}
            onBlur={() => live.touch('siteName')}
          />
        </SettingRow>
        <SettingRow
          id="setting-titleTemplate"
          settingId="titleTemplate"
          label={t(`${P}.field.titleTemplate`)}
          help={t(`${P}.search.title-template-help`, { max: BOUNDS.titleTemplate })}
          error={live.has('titleTemplate') ? errorReason('titleTemplate') : undefined}
          changed={d.titleTemplate.trim() !== savedDraft.titleTemplate.trim()}
          disabled={!canEdit}
        >
          <SettingInput
            name="titleTemplate"
            dir="ltr"
            autoComplete="off"
            maxLength={BOUNDS.titleTemplate + 40}
            value={d.titleTemplate}
            onChange={(event) => setDraft({ titleTemplate: event.target.value })}
            onBlur={() => live.touch('titleTemplate')}
          />
        </SettingRow>
        <SettingRow
          id="setting-defaultDescription"
          settingId="defaultDescription"
          label={t(`${P}.field.defaultDescription`)}
          help={t(`${P}.search.description-help`, {
            min: BOUNDS.descriptionMin,
            max: BOUNDS.descriptionMax,
          })}
          error={live.has('defaultDescription') ? errorReason('defaultDescription') : undefined}
          changed={d.defaultDescription.trim() !== savedDraft.defaultDescription.trim()}
          disabled={!canEdit}
        >
          <SettingTextArea
            name="defaultDescription"
            rows={3}
            value={d.defaultDescription}
            counter={t(`${P}.search.counter`, {
              count: descriptionLength,
              max: BOUNDS.descriptionMax,
            })}
            onChange={(event) => setDraft({ defaultDescription: event.target.value })}
            onBlur={() => live.touch('defaultDescription')}
          />
        </SettingRow>
        {pictureRow(
          'share',
          d.shareImageId,
          t(`${P}.field.shareImage`),
          t(`${P}.search.share-help`),
        )}
        {d.shareImageId === null ? null : (
          <SettingRow
            id="setting-shareAlt"
            settingId="shareAlt"
            label={t(`${P}.field.shareAlt`)}
            help={t(`${P}.search.alt-help`, { max: BOUNDS.alt })}
            error={live.has('shareAlt') ? errorReason('shareAlt') : undefined}
            changed={d.shareAlt.trim() !== savedDraft.shareAlt.trim()}
            disabled={!canEdit}
          >
            <SettingInput
              name="shareAlt"
              autoComplete="off"
              maxLength={BOUNDS.alt + 40}
              value={d.shareAlt}
              onChange={(event) => setDraft({ shareAlt: event.target.value })}
              onBlur={() => live.touch('shareAlt')}
            />
          </SettingRow>
        )}
        <SettingRow
          settingId="sellerPages"
          label={t(`${P}.field.sellerPages`)}
          help={t(`${P}.search.seller-pages-help`)}
          changed={d.sellerPages !== savedDraft.sellerPages}
          disabled={!canEdit}
        >
          <SettingSelect
            name="sellerPages"
            value={d.sellerPages}
            options={SELLER_PAGES.map((value) => ({
              value,
              label: t(`${P}.seller-pages.${value}`),
            }))}
            onChange={(event) => setDraft({ sellerPages: event.target.value as SellerPages })}
          />
        </SettingRow>
        <div
          role="group"
          className="flex flex-col gap-6 px-5 py-4 md:flex-row"
          aria-label={t(`${P}.previews.title`)}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="text-sm font-medium">{t(`${P}.previews.google`)}</span>
            <GooglePreview
              address={t(`${P}.previews.address`)}
              title={sampleTitle}
              description={d.defaultDescription.trim()}
            />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <span className="text-sm font-medium">{t(`${P}.previews.share`)}</span>
            <SharePreview
              imageId={d.shareImageId}
              alt={d.shareAlt}
              site={d.siteName.trim()}
              title={sampleTitle}
              description={d.defaultDescription.trim()}
              emptyLabel={t(`${P}.previews.no-picture`)}
            />
          </div>
        </div>
      </SettingsSection>

      <SettingsSection title={t(`${P}.icon.title`)} description={t(`${P}.icon.intro`)}>
        {pictureRow('icon', d.iconId, t(`${P}.field.siteIcon`), undefined)}
      </SettingsSection>

      {pageTypes.section}
      <BusinessCard {...manageProps} />
      <ToolsCard {...manageProps} />
      {history.section}
    </SettingsPage>
  );
}
